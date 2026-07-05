/**
 * 从 deposit wallet 批准 pUSD 给交易所合约。
 * 运行前确保 wallet 已部署且已充值 pUSD。
 */
import { BuilderConfig, BuilderApiKeyCreds } from "@polymarket/builder-signing-sdk";
import { RelayClient, type DepositWalletCall } from "@polymarket/builder-relayer-client";
import { createWalletClient, encodeFunctionData, Hex, http, maxUint256 } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { polygon } from "viem/chains";

const ERC20_ABI = [
  {
    name: "approve",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [
      { name: "spender", type: "address" },
      { name: "amount", type: "uint256" },
    ],
    outputs: [{ type: "bool" }],
  },
] as const;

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
  const pusd = requireEnv("PUSD_ADDRESS") as Hex;
  const exchange = requireEnv("EXCHANGE_ADDRESS") as Hex;

  const approveCalldata = encodeFunctionData({
    abi: ERC20_ABI,
    functionName: "approve",
    args: [exchange, maxUint256],
  });

  const calls: DepositWalletCall[] = [
    { target: pusd, value: "0", data: approveCalldata },
  ];

  const deadline = Math.floor(Date.now() / 1000 + 600).toString();
  const response = await relayer.executeDepositWalletBatch(
    calls,
    depositWalletAddress,
    deadline,
  );
  const confirmed = await response.wait();
  console.log("Approve confirmed:", confirmed);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
