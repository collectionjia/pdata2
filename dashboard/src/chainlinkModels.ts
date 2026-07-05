export type ChainlinkMethod = "linear" | "ewma" | "revert";

export const CHAINLINK_METHODS: {
  id: ChainlinkMethod;
  label: string;
  desc: string;
}[] = [
  { id: "linear", label: "线性外推", desc: "近期 Chainlink 价格斜率" },
  { id: "ewma", label: "EWMA 趋势", desc: "指数加权趋势延续" },
  { id: "revert", label: "均值回归", desc: "向本轮开始价回归" },
];
