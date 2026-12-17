# Arbi contracts

`ArbiStaking` lets anyone stake $ARBIPOOL to unlock Arbi Pro (the arbistocks engine) on arbipool.de.

- Stakes belong to the staker. The owner cannot move, freeze or slash them.
- Unstaking takes two steps. `requestUnstake` stops the tokens counting toward Pro straight away. `withdraw` pays them out after the cooldown (7 days by default, 30 at most). A new request restarts the cooldown for everything pending, and `cancelUnstake` puts it all back.
- There are no rewards and no yield: staking only unlocks access.
- Owner powers are limited to the Pro threshold, the cooldown for future requests, and recovering tokens sent to the contract by mistake. Stakers' tokens can never be recovered this way.
- The app reads everything for one wallet with `status(address)`.

Robinhood Chain mainnet: chain id **4663**. Gas is paid in ETH.

## Setup

[Foundry](https://getfoundry.sh) is required.

```bash
git submodule update --init --recursive
cd contracts
forge test
```

## Deploy

The deployer is `0xdB7d091a030034554D4f1cc306b2cA1cE3c30af1`. It needs a little ETH on Robinhood Chain for gas: about 1.2M gas, well under 0.001 ETH at current prices.

1. Deploy $ARBIPOOL first and note its address.
2. Import the deployer key into an encrypted Foundry keystore. Run this in your own terminal; the key is typed there and never stored in plain text.

   ```bash
   cast wallet import arbi-deployer --interactive
   ```

3. Dry run, which sends nothing:

   ```bash
   TOKEN=0xYourArbipoolToken PRO_THRESHOLD_TOKENS=100000 \
   forge script script/DeployArbiStaking.s.sol --rpc-url robinhood \
     --account arbi-deployer --sender 0xdB7d091a030034554D4f1cc306b2cA1cE3c30af1
   ```

4. Deploy by running the same command with `--broadcast` added.

5. Optionally, verify the source on Blockscout:

   ```bash
   forge verify-contract <ArbiStaking address> src/ArbiStaking.sol:ArbiStaking \
     --chain 4663 --verifier blockscout --verifier-url https://robinhoodchain.blockscout.com/api/ \
     --constructor-args $(cast abi-encode "constructor(address,address,uint256,uint64)" \
       0xYourArbipoolToken 0xdB7d091a030034554D4f1cc306b2cA1cE3c30af1 <threshold in base units> 604800)
   ```

| Env | Meaning | Default |
|---|---|---|
| `TOKEN` | $ARBIPOOL address | required |
| `PRO_THRESHOLD_TOKENS` | Whole tokens staked for Pro | required |
| `COOLDOWN_DAYS` | Unstake cooldown, at most 30 | `7` |
| `OWNER` | Owner of the staking contract | the deployer |

The `robinhood` RPC alias points at `https://robinhood.drpc.org`. Some Indonesian ISPs, Telkomsel among them, block every robinhood.com domain, including the official `rpc.mainnet.chain.robinhood.com`. Outside those networks, `--rpc-url robinhood_official` uses the official endpoint.

## After deploying

Send the ArbiStaking address to whoever maintains the site. It goes into `src/config.ts` so arbipool.de can read stakes and gate Pro.

The owner can change the threshold later without redeploying:

```bash
cast send <ArbiStaking address> "setProThreshold(uint256)" <base units> \
  --rpc-url robinhood --account arbi-deployer
```
