import type { BookLevel } from "./types";

function fmt(v: string | null | undefined, digits = 4) {
  if (!v) return "—";
  const n = Number(v);
  return Number.isFinite(n) ? n.toFixed(digits) : v;
}

export function OrderBookPanel({
  title,
  bids,
  asks,
}: {
  title: string;
  bids: BookLevel[];
  asks: BookLevel[];
}) {
  return (
    <div className="card span-6">
      <h2>{title}</h2>
      <div className="book-grid">
        <div className="book-side bids">
          <h3>买盘</h3>
          <table className="book-table">
            <thead>
              <tr>
                <th>价格</th>
                <th>数量</th>
              </tr>
            </thead>
            <tbody>
              {bids.length === 0 ? (
                <tr>
                  <td colSpan={2} className="empty">
                    暂无买盘
                  </td>
                </tr>
              ) : (
                bids.map((l, i) => (
                  <tr key={`b-${i}`}>
                    <td>{fmt(l.price)}</td>
                    <td>{fmt(l.size, 2)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <div className="book-side asks">
          <h3>卖盘</h3>
          <table className="book-table">
            <thead>
              <tr>
                <th>价格</th>
                <th>数量</th>
              </tr>
            </thead>
            <tbody>
              {asks.length === 0 ? (
                <tr>
                  <td colSpan={2} className="empty">
                    暂无卖盘
                  </td>
                </tr>
              ) : (
                asks.map((l, i) => (
                  <tr key={`a-${i}`}>
                    <td>{fmt(l.price)}</td>
                    <td>{fmt(l.size, 2)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
