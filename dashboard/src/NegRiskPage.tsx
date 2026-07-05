import { NegRiskScreenPanel } from "./NegRiskScreenPanel";

export default function NegRiskPage() {
  return (
    <div className="app negrisk-page">
      <header className="header negrisk-page-header">
        <div className="header-top-actions">
          <a href="/" className="header-tool-btn">
            ← 返回监控
          </a>
        </div>
        <div className="title-block">
          <h1>NegRisk 全站筛选</h1>
          <p>Polymarket NegRisk 互斥事件 · 唯一获胜结果 · 高胜率策略筛选</p>
        </div>
      </header>

      <NegRiskScreenPanel />
    </div>
  );
}
