import type { EventLog } from "./types";

function eventKindLabel(kind: string) {
  switch (kind) {
    case "fill":
      return "成交";
    case "requote":
      return "报价";
    case "order":
      return "订单";
    case "info":
      return "信息";
    default:
      return kind;
  }
}

export function EventLogPanel({
  events,
  embedded = false,
}: {
  events: EventLog[];
  embedded?: boolean;
}) {
  const content =
    events.length === 0 ? (
      <div className="empty">等待事件…</div>
    ) : (
      <div className="events">
        {events.map((e, i) => (
          <div key={`${e.time}-${i}`} className={`event ${e.kind}`}>
            <span className="time">{e.time}</span>
            <span className="kind">{eventKindLabel(e.kind)}</span>
            <span>{e.message}</span>
          </div>
        ))}
      </div>
    );

  if (embedded) {
    return <div className="event-log embedded">{content}</div>;
  }

  return (
    <div className="card span-12 event-log">
      <h2>事件日志</h2>
      {content}
    </div>
  );
}
