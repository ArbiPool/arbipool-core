// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {ArbiStaking} from "../src/ArbiStaking.sol";

contract MockToken is ERC20 {
    constructor() ERC20("Arbipool", "ARBIPOOL") {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}

/// Burns 2% of every transfer, like some launchpad tokens with a tax.
contract TaxToken is ERC20 {
    constructor() ERC20("Taxed", "TAX") {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function _update(address from, address to, uint256 value) internal override {
        if (from != address(0) && to != address(0)) {
            uint256 fee = value / 50;
            super._update(from, address(0), fee);
            value -= fee;
        }
        super._update(from, to, value);
    }
}

contract ArbiStakingTest is Test {
    MockToken token;
    ArbiStaking staking;

    address owner = 0xdB7d091a030034554D4f1cc306b2cA1cE3c30af1;
    address alice = makeAddr("alice");
    address bob = makeAddr("bob");

    uint256 constant THRESHOLD = 100_000e18;
    uint64 constant COOLDOWN = 7 days;

    function setUp() public {
        token = new MockToken();
        staking = new ArbiStaking(IERC20(address(token)), owner, THRESHOLD, COOLDOWN);
        token.mint(alice, 1_000_000e18);
        token.mint(bob, 1_000_000e18);
        vm.prank(alice);
        token.approve(address(staking), type(uint256).max);
        vm.prank(bob);
        token.approve(address(staking), type(uint256).max);
    }

    function _stake(address who, uint256 amount) internal {
        vm.prank(who);
        staking.stake(amount);
    }

    // --- deployment ---

    function test_constructor() public view {
        assertEq(address(staking.token()), address(token));
        assertEq(staking.owner(), owner);
        assertEq(staking.proThreshold(), THRESHOLD);
        assertEq(staking.cooldown(), COOLDOWN);
    }

    function test_constructor_rejectsZeroToken() public {
        vm.expectRevert(ArbiStaking.ZeroAddress.selector);
        new ArbiStaking(IERC20(address(0)), owner, THRESHOLD, COOLDOWN);
    }

    function test_constructor_rejectsLongCooldown() public {
        vm.expectRevert(abi.encodeWithSelector(ArbiStaking.CooldownTooLong.selector, uint64(31 days), uint64(30 days)));
        new ArbiStaking(IERC20(address(token)), owner, THRESHOLD, 31 days);
    }

    // --- staking and Pro ---

    function test_stake_belowThresholdIsNotPro() public {
        _stake(alice, THRESHOLD - 1);
        assertFalse(staking.isPro(alice));
        (uint256 s,,) = staking.accountOf(alice);
        assertEq(s, THRESHOLD - 1);
    }

    function test_stake_atThresholdIsPro() public {
        _stake(alice, THRESHOLD);
        assertTrue(staking.isPro(alice));
        assertEq(staking.totalStaked(), THRESHOLD);
        assertEq(token.balanceOf(address(staking)), THRESHOLD);
    }

    function test_stake_addsUp() public {
        _stake(alice, 60_000e18);
        _stake(alice, 40_000e18);
        assertTrue(staking.isPro(alice));
    }

    function test_stake_zeroReverts() public {
        vm.expectRevert(ArbiStaking.ZeroAmount.selector);
        _stake(alice, 0);
    }

    function test_zeroThreshold_stillNeedsSomeStake() public {
        vm.prank(owner);
        staking.setProThreshold(0);
        assertFalse(staking.isPro(alice));
        _stake(alice, 1);
        assertTrue(staking.isPro(alice));
    }

    function test_status_returnsEverything() public {
        _stake(alice, THRESHOLD);
        vm.prank(alice);
        staking.requestUnstake(1e18);
        (bool pro, uint256 s, uint256 p, uint64 unlockAt, uint256 thr, uint64 cd) = staking.status(alice);
        assertFalse(pro); // dropped one token below the threshold
        assertEq(s, THRESHOLD - 1e18);
        assertEq(p, 1e18);
        assertEq(unlockAt, uint64(block.timestamp) + COOLDOWN);
        assertEq(thr, THRESHOLD);
        assertEq(cd, COOLDOWN);
    }

    // --- unstaking ---

    function test_requestUnstake_dropsProImmediately() public {
        _stake(alice, THRESHOLD);
        vm.prank(alice);
        staking.requestUnstake(THRESHOLD);
        assertFalse(staking.isPro(alice));
        assertEq(staking.totalStaked(), 0);
        assertEq(staking.totalPending(), THRESHOLD);
    }

    function test_requestUnstake_moreThanStakedReverts() public {
        _stake(alice, 10e18);
        vm.expectRevert(abi.encodeWithSelector(ArbiStaking.InsufficientStake.selector, 10e18, 11e18));
        vm.prank(alice);
        staking.requestUnstake(11e18);
    }

    function test_withdraw_beforeCooldownReverts() public {
        _stake(alice, 10e18);
        vm.prank(alice);
        staking.requestUnstake(10e18);
        vm.warp(block.timestamp + COOLDOWN - 1);
        vm.expectRevert(abi.encodeWithSelector(ArbiStaking.StillCoolingDown.selector, uint64(1 + COOLDOWN)));
        vm.prank(alice);
        staking.withdraw();
    }

    function test_withdraw_afterCooldownPaysOut() public {
        uint256 start = token.balanceOf(alice);
        _stake(alice, 10e18);
        vm.prank(alice);
        staking.requestUnstake(10e18);
        vm.warp(block.timestamp + COOLDOWN);
        vm.prank(alice);
        staking.withdraw();
        assertEq(token.balanceOf(alice), start);
        assertEq(staking.totalPending(), 0);
        (, uint256 p, uint64 u) = staking.accountOf(alice);
        assertEq(p, 0);
        assertEq(u, 0);
    }

    function test_withdraw_nothingPendingReverts() public {
        vm.expectRevert(ArbiStaking.NothingPending.selector);
        vm.prank(alice);
        staking.withdraw();
    }

    function test_secondRequestRestartsCooldown() public {
        _stake(alice, 10e18);
        vm.prank(alice);
        staking.requestUnstake(4e18);
        vm.warp(block.timestamp + 5 days);
        vm.prank(alice);
        staking.requestUnstake(6e18);
        (, uint256 p, uint64 u) = staking.accountOf(alice);
        assertEq(p, 10e18);
        assertEq(u, uint64(block.timestamp) + COOLDOWN);
    }

    function test_cancelUnstake_restoresPro() public {
        _stake(alice, THRESHOLD);
        vm.prank(alice);
        staking.requestUnstake(THRESHOLD);
        vm.prank(alice);
        staking.cancelUnstake();
        assertTrue(staking.isPro(alice));
        assertEq(staking.totalPending(), 0);
        assertEq(staking.totalStaked(), THRESHOLD);
    }

    function test_cancelUnstake_nothingPendingReverts() public {
        vm.expectRevert(ArbiStaking.NothingPending.selector);
        vm.prank(alice);
        staking.cancelUnstake();
    }

    function test_cooldownChange_doesNotMoveExistingUnlock() public {
        _stake(alice, 10e18);
        vm.prank(alice);
        staking.requestUnstake(10e18);
        vm.prank(owner);
        staking.setCooldown(30 days);
        vm.warp(block.timestamp + COOLDOWN);
        vm.prank(alice);
        staking.withdraw(); // still the original 7 days
    }

    // --- owner powers ---

    function test_onlyOwnerCanSetThings() public {
        vm.startPrank(alice);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, alice));
        staking.setProThreshold(1);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, alice));
        staking.setCooldown(1);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, alice));
        staking.recover(IERC20(address(token)), alice, 0);
        vm.stopPrank();
    }

    function test_setCooldown_capped() public {
        vm.expectRevert(abi.encodeWithSelector(ArbiStaking.CooldownTooLong.selector, uint64(30 days + 1), uint64(30 days)));
        vm.prank(owner);
        staking.setCooldown(30 days + 1);
    }

    function test_recover_cannotTouchStakes() public {
        _stake(alice, 10e18);
        vm.prank(alice);
        staking.requestUnstake(4e18);
        vm.expectRevert(abi.encodeWithSelector(ArbiStaking.ExceedsSurplus.selector, 0, 1));
        vm.prank(owner);
        staking.recover(IERC20(address(token)), owner, 1);
    }

    function test_recover_onlySurplusOfStakedToken() public {
        _stake(alice, 10e18);
        vm.prank(bob);
        token.transfer(address(staking), 3e18); // sent by mistake
        vm.prank(owner);
        staking.recover(IERC20(address(token)), bob, 3e18);
        assertEq(token.balanceOf(address(staking)), 10e18);
    }

    function test_recover_otherTokenFully() public {
        MockToken other = new MockToken();
        other.mint(address(staking), 5e18);
        vm.prank(owner);
        staking.recover(IERC20(address(other)), owner, 5e18);
        assertEq(other.balanceOf(owner), 5e18);
    }

    function test_ownershipTransferIsTwoStep() public {
        vm.prank(owner);
        staking.transferOwnership(bob);
        assertEq(staking.owner(), owner);
        vm.prank(bob);
        staking.acceptOwnership();
        assertEq(staking.owner(), bob);
    }

    // --- fee-on-transfer tokens ---

    function test_taxToken_creditsWhatArrived() public {
        TaxToken t = new TaxToken();
        ArbiStaking s = new ArbiStaking(IERC20(address(t)), owner, 1, COOLDOWN);
        t.mint(alice, 100e18);
        vm.startPrank(alice);
        t.approve(address(s), type(uint256).max);
        s.stake(100e18);
        (uint256 staked,,) = s.accountOf(alice);
        assertEq(staked, 98e18);
        s.requestUnstake(98e18);
        vm.warp(block.timestamp + COOLDOWN);
        s.withdraw();
        vm.stopPrank();
        assertEq(t.balanceOf(address(s)), 0);
    }

    // --- fuzz: the contract always holds what it owes ---

    function testFuzz_accountingHolds(uint96 a, uint96 b, uint96 out, bool cancel, uint32 wait) public {
        uint256 sa = bound(uint256(a), 1, 1_000_000e18);
        uint256 sb = bound(uint256(b), 1, 1_000_000e18);
        _stake(alice, sa);
        _stake(bob, sb);
        uint256 o = bound(uint256(out), 1, sa);
        vm.prank(alice);
        staking.requestUnstake(o);
        if (cancel) {
            vm.prank(alice);
            staking.cancelUnstake();
        } else {
            vm.warp(block.timestamp + uint256(wait));
            if (wait >= COOLDOWN) {
                vm.prank(alice);
                staking.withdraw();
            }
        }
        assertEq(token.balanceOf(address(staking)), staking.totalStaked() + staking.totalPending());
        (uint256 aS, uint256 aP,) = staking.accountOf(alice);
        (uint256 bS, uint256 bP,) = staking.accountOf(bob);
        assertEq(staking.totalStaked(), aS + bS);
        assertEq(staking.totalPending(), aP + bP);
    }
}
