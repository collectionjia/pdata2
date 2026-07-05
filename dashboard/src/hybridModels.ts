export type HybridMethod = "blend_avg" | "blend_ewma" | "blend_consensus";

export const HYBRID_METHODS: {
  id: HybridMethod;
  label: string;
  desc: string;
}[] = [
  {
    id: "blend_avg",
    label: "双源均价",
    desc: "Kronos-base 与 Chainlink 三方式均价各 50%",
  },
  {
    id: "blend_ewma",
    label: "Kronos × EWMA",
    desc: "Kronos-base 与 Chainlink EWMA 趋势各 50%",
  },
  {
    id: "blend_consensus",
    label: "共识融合",
    desc: "Kronos + Chainlink 多数同向时取均价，分歧取多数派均价",
  },
];
