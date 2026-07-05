export type KronosModelSize = "mini" | "small" | "base";

export const KRONOS_MODELS: {
  id: KronosModelSize;
  label: string;
  desc: string;
}[] = [
  { id: "mini", label: "Kronos-mini", desc: "快速 · 4.1M 参数" },
  { id: "small", label: "Kronos-small", desc: "平衡 · 24.7M 参数" },
  { id: "base", label: "Kronos-base", desc: "精准 · 102.3M 参数" },
];
