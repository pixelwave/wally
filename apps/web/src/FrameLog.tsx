export type FrameTrace = {
  wake?: string;
  clock?: string;
  decision?: string;
  reason?: string;
  sleepSeconds?: number;
  events?: unknown;
};

function part(value: unknown) {
  return typeof value === "string" && value ? value : "—";
}

export type FrameEvent = {
  at?: string;
  decision?: string;
  reason?: string;
  clock?: string;
  wake?: string;
  sleepSeconds?: number;
  events?: unknown;
};

function summary(item: { decision?: string; reason?: string; clock?: string; wake?: string; sleepSeconds?: number }) {
  const sleep = typeof item.sleepSeconds === "number" ? `${item.sleepSeconds}s` : "—";
  return `${part(item.decision)} · ${part(item.reason)} · ${part(item.clock)} · ${part(item.wake)} · ${sleep}`;
}

function eventLines(value: unknown) {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

export function FrameEvents({ events }: { events: FrameEvent[] | null | undefined }) {
  if (!events?.length) return null;
  return (
    <div className="frame-events">
      {events.map((item, index) => (
        <article key={`${item.at ?? "event"}-${index}`}>
          <p>
            {part(item.at)} · {summary(item)}
          </p>
          {eventLines(item.events).length ? (
            <ul>
              {eventLines(item.events).map((event, eventIndex) => (
                <li key={`${eventIndex}-${event}`}>{event}</li>
              ))}
            </ul>
          ) : null}
        </article>
      ))}
    </div>
  );
}

export default function FrameLog({ trace }: { trace: FrameTrace | null | undefined }) {
  if (!trace) return null;
  const events = eventLines(trace.events);
  return (
    <div className="frame-log">
      <h3>Frame log</h3>
      <p>{summary(trace)}</p>
      {events.length ? (
        <ol>
          {events.map((event, index) => (
            <li key={`${index}-${event}`}>{event}</li>
          ))}
        </ol>
      ) : null}
    </div>
  );
}
