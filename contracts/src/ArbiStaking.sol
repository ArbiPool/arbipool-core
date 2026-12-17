// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Ownable, Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @title  ArbiStaking
/// @notice Stake $ARBIPOOL to unlock Arbi Pro (the arbistocks engine) on arbipool.de.
///
///         - Stakes belong to the staker. The owner cannot move, freeze or slash them; the only
///           owner powers are the Pro threshold, the cooldown for future unstake requests (capped
///           at 30 days) and recovering tokens sent here by mistake (never stakers' tokens).
///         - Unstaking is two steps: `requestUnstake` moves tokens out of the Pro balance into a
///           pending balance, and `withdraw` pays it out once the cooldown has passed. A new
///           request restarts the cooldown for everything pending.
///         - No rewards and no yield: staking only unlocks access.
///         - Fee-on-transfer tokens are credited with what actually arrived.
contract ArbiStaking is Ownable2Step, ReentrancyGuard {
    using SafeERC20 for IERC20;

    /// @notice The longest cooldown the owner can set.
    uint64 public constant MAX_COOLDOWN = 30 days;

    /// @notice The staked token ($ARBIPOOL).
    IERC20 public immutable token;

    /// @notice Active stake (in token base units) an account needs to count as Pro.
    uint256 public proThreshold;

    /// @notice Delay between `requestUnstake` and `withdraw` for new requests.
    uint64 public cooldown;

    struct Account {
        uint256 staked; // active stake, counts toward Pro
        uint256 pending; // requested to unstake, waiting for the cooldown
        uint64 unlockAt; // when `pending` can be withdrawn
    }

    mapping(address => Account) private _accounts;

    /// @notice Sum of all active stakes.
    uint256 public totalStaked;

    /// @notice Sum of all pending (cooling down) balances.
    uint256 public totalPending;

    event Staked(address indexed user, uint256 amount, uint256 newStake);
    event UnstakeRequested(address indexed user, uint256 amount, uint256 pending, uint64 unlockAt);
    event UnstakeCancelled(address indexed user, uint256 amount, uint256 newStake);
    event Withdrawn(address indexed user, uint256 amount);
    event ProThresholdSet(uint256 previous, uint256 current);
    event CooldownSet(uint64 previous, uint64 current);
    event Recovered(address indexed token, address indexed to, uint256 amount);

    error ZeroAmount();
    error ZeroAddress();
    error NothingReceived();
    error InsufficientStake(uint256 staked, uint256 requested);
    error NothingPending();
    error StillCoolingDown(uint64 unlockAt);
    error CooldownTooLong(uint64 requested, uint64 max);
    error ExceedsSurplus(uint256 surplus, uint256 requested);

    constructor(IERC20 token_, address owner_, uint256 proThreshold_, uint64 cooldown_) Ownable(owner_) {
        if (address(token_) == address(0)) revert ZeroAddress();
        if (cooldown_ > MAX_COOLDOWN) revert CooldownTooLong(cooldown_, MAX_COOLDOWN);
        token = token_;
        proThreshold = proThreshold_;
        cooldown = cooldown_;
        emit ProThresholdSet(0, proThreshold_);
        emit CooldownSet(0, cooldown_);
    }

    // ------------------------------------------------------------------
    // Staker actions
    // ------------------------------------------------------------------

    /// @notice Stake `amount` tokens. Approve this contract for `amount` first.
    function stake(uint256 amount) external nonReentrant {
        if (amount == 0) revert ZeroAmount();
        uint256 before = token.balanceOf(address(this));
        token.safeTransferFrom(msg.sender, address(this), amount);
        uint256 received = token.balanceOf(address(this)) - before;
        if (received == 0) revert NothingReceived();

        Account storage a = _accounts[msg.sender];
        a.staked += received;
        totalStaked += received;
        emit Staked(msg.sender, received, a.staked);
    }

    /// @notice Start the cooldown on `amount` of your active stake. It stops counting toward Pro now.
    function requestUnstake(uint256 amount) external {
        if (amount == 0) revert ZeroAmount();
        Account storage a = _accounts[msg.sender];
        if (amount > a.staked) revert InsufficientStake(a.staked, amount);

        a.staked -= amount;
        a.pending += amount;
        totalStaked -= amount;
        totalPending += amount;
        a.unlockAt = uint64(block.timestamp) + cooldown;
        emit UnstakeRequested(msg.sender, amount, a.pending, a.unlockAt);
    }

    /// @notice Put everything that is cooling down back into your active stake.
    function cancelUnstake() external {
        Account storage a = _accounts[msg.sender];
        uint256 amount = a.pending;
        if (amount == 0) revert NothingPending();

        a.pending = 0;
        a.unlockAt = 0;
        a.staked += amount;
        totalPending -= amount;
        totalStaked += amount;
        emit UnstakeCancelled(msg.sender, amount, a.staked);
    }

    /// @notice Withdraw your pending balance once its cooldown has passed.
    function withdraw() external nonReentrant {
        Account storage a = _accounts[msg.sender];
        uint256 amount = a.pending;
        if (amount == 0) revert NothingPending();
        if (block.timestamp < a.unlockAt) revert StillCoolingDown(a.unlockAt);

        a.pending = 0;
        a.unlockAt = 0;
        totalPending -= amount;
        token.safeTransfer(msg.sender, amount);
        emit Withdrawn(msg.sender, amount);
    }

    // ------------------------------------------------------------------
    // Views
    // ------------------------------------------------------------------

    /// @notice An account's active stake, pending balance and unlock time.
    function accountOf(address user) external view returns (uint256 staked, uint256 pending, uint64 unlockAt) {
        Account storage a = _accounts[user];
        return (a.staked, a.pending, a.unlockAt);
    }

    /// @notice Whether `user` currently has Arbi Pro.
    function isPro(address user) public view returns (bool) {
        uint256 s = _accounts[user].staked;
        return s > 0 && s >= proThreshold;
    }

    /// @notice Everything the arbipool.de app reads for one wallet, in one call.
    function status(address user)
        external
        view
        returns (bool pro, uint256 staked, uint256 pending, uint64 unlockAt, uint256 threshold, uint64 cooldown_)
    {
        Account storage a = _accounts[user];
        return (isPro(user), a.staked, a.pending, a.unlockAt, proThreshold, cooldown);
    }

    // ------------------------------------------------------------------
    // Owner
    // ------------------------------------------------------------------

    /// @notice Set the active stake needed for Pro.
    function setProThreshold(uint256 newThreshold) external onlyOwner {
        emit ProThresholdSet(proThreshold, newThreshold);
        proThreshold = newThreshold;
    }

    /// @notice Set the cooldown for future unstake requests. Requests already made keep their unlock time.
    function setCooldown(uint64 newCooldown) external onlyOwner {
        if (newCooldown > MAX_COOLDOWN) revert CooldownTooLong(newCooldown, MAX_COOLDOWN);
        emit CooldownSet(cooldown, newCooldown);
        cooldown = newCooldown;
    }

    /// @notice Recover tokens sent here by mistake. For the staked token, only the surplus above
    ///         what stakers are owed can leave.
    function recover(IERC20 asset, address to, uint256 amount) external onlyOwner nonReentrant {
        if (to == address(0)) revert ZeroAddress();
        if (asset == token) {
            uint256 owed = totalStaked + totalPending;
            uint256 bal = token.balanceOf(address(this));
            uint256 surplus = bal > owed ? bal - owed : 0;
            if (amount > surplus) revert ExceedsSurplus(surplus, amount);
        }
        asset.safeTransfer(to, amount);
        emit Recovered(address(asset), to, amount);
    }
}
