// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Script, console2} from "forge-std/Script.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {ArbiStaking} from "../src/ArbiStaking.sol";

/// Deploys ArbiStaking for $ARBIPOOL.
///
/// Env:
///   TOKEN                 $ARBIPOOL token address (required)
///   PRO_THRESHOLD_TOKENS  whole tokens staked for Pro, e.g. 100000 (required)
///   COOLDOWN_DAYS         unstake cooldown in days, default 7 (max 30)
///   OWNER                 owner of the staking contract, default the Arbi deployer
///
/// Dry run (no transaction):  forge script script/DeployArbiStaking.s.sol --rpc-url robinhood --sender <deployer>
/// Deploy:                    add  --account <keystore> --broadcast
contract DeployArbiStaking is Script {
    uint256 constant ROBINHOOD_CHAIN = 4663;
    address constant ARBI_DEPLOYER = 0xdB7d091a030034554D4f1cc306b2cA1cE3c30af1;

    function run() external returns (ArbiStaking staking) {
        address tokenAddr = vm.envAddress("TOKEN");
        uint256 wholeTokens = vm.envUint("PRO_THRESHOLD_TOKENS");
        uint256 cooldownDays = vm.envOr("COOLDOWN_DAYS", uint256(7));
        address owner = vm.envOr("OWNER", ARBI_DEPLOYER);

        require(block.chainid == ROBINHOOD_CHAIN || block.chainid == 31337, "not Robinhood Chain (4663)");
        // Only the Arbi deployer ships the mainnet contract; a wrong keystore stops here, before any transaction.
        require(block.chainid == 31337 || msg.sender == ARBI_DEPLOYER, "sender is not the Arbi deployer 0xdB7d...0af1");
        require(tokenAddr.code.length > 0, "TOKEN has no code on this chain");
        require(cooldownDays <= 30, "COOLDOWN_DAYS above 30");

        uint8 decimals = IERC20Metadata(tokenAddr).decimals();
        string memory symbol = IERC20Metadata(tokenAddr).symbol();
        uint256 threshold = wholeTokens * 10 ** decimals;

        console2.log("chain id        ", block.chainid);
        console2.log("token           ", tokenAddr);
        console2.log("token symbol    ", symbol);
        console2.log("pro threshold   ", wholeTokens, symbol);
        console2.log("cooldown (days) ", cooldownDays);
        console2.log("owner           ", owner);
        console2.log("deployer        ", msg.sender);

        vm.startBroadcast();
        staking = new ArbiStaking(IERC20(tokenAddr), owner, threshold, uint64(cooldownDays * 1 days));
        vm.stopBroadcast();

        console2.log("ArbiStaking     ", address(staking));
    }
}
