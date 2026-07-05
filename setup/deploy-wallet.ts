/**
 * 一次性部署 deposit wallet。
 * 运行: cd setup && npm install && npm run deploy-wallet
 *
 * 需要 Builder API credentials（polymarket.com/settings → Builder）。
 */
import { BuilderConfig, BuilderApiKeyCreds } from "@polymarket/builder-signing-sdk";
import { RelayClient } from "@polymarket/builder-relayer-client";
import { createWalletClient, Hex, http } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { polygon } from "viem/chains";

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing env: ${name}`);
  return value;
}

async function main() {
  const privateKey = requireEnv("PRIVATE_KEY") as Hex;
  const account = privateKeyToAccount(privateKey);
  const walletClient = createWalletClient({
    account,
    chain: polygon,
    transport: http(requireEnv("RPC_URL")),
  });

  const builderCreds: BuilderApiKeyCreds = {
    key: requireEnv("BUILDER_API_KEY"),
    secret: requireEnv("BUILDER_SECRET"),
    passphrase: requireEnv("BUILDER_PASS_PHRASE"),
  };

  const relayer = new RelayClient(
    requireEnv("RELAYER_URL"),
    Number(process.env.CHAIN_ID ?? 137),
    walletClient,
    new BuilderConfig({ localBuilderCreds: builderCreds }),
  );

  const depositWalletAddress = await relayer.deriveDepositWalletAddress();
  console.log("Derived deposit wallet:", depositWalletAddress);

  const response = await relayer.deployDepositWallet();
  const confirmed = await response.wait();
  console.log("Deploy confirmed:", confirmed);

  console.log("\nNext steps:");
  console.log("1. Fund pUSD to:", depositWalletAddress);
  console.log("2. Run: npm run approve");
  console.log("3. Get API keys from polymarket.com/settings");
  console.log("4. Set DEPOSIT_WALLET_ADDRESS in .env and start mm-bot");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
