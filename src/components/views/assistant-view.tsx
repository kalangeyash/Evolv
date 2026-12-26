"use client";
import * as React from "react";
import Link from "next/link";
import { Send } from "lucide-react";
import { usePersonalData } from "@/hooks/use-v3";
import { EXAMPLES, parseQuery, type StructuredQuery } from "@/lib/assistant/query";
import { answerQuery, type Answer } from "@/lib/assistant/answer";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardBody } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SkeletonPage } from "@/components/ui/feedback";
import { DailyBars } from "@/components/charts/daily-bars";
import { isISODate } from "@/lib/utils/dates";

interface Turn {
  id: number;
  question: string;
  answer?: Answer;
  clarify?: { message: string; options: string[] };
  unsupported?: { message: string; examples: string[] };
}

export function AssistantView() {
  const data = usePersonalData(400);
  const [turns, setTurns] = React.useState<Turn[]>([]);
  const [text, setText] = React.useState("");
  const [context, setContext] = React.useState<StructuredQuery | null>(null);
  const endRef = React.useRef<HTMLDivElement>(null);
  const nextId = React.useRef(1);
  React.useEffect(() => endRef.current?.scrollIntoView({ block: "end", behavior: "smooth" }), [turns.length]);
  if (!data) return <SkeletonPage />;

  const ask = (q: string) => {
    const question = q.trim();
    if (!question) return;
    const r = parseQuery(question, data.today, context);
    const turn: Turn = { id: nextId.current++, question };
    if (r.kind === "query") {
      turn.answer = answerQuery(r.query, data.assistant);
      setContext(r.query);
    } else if (r.kind === "clarify") turn.clarify = { message: r.message, options: r.options };
    else turn.unsupported = { message: r.message, examples: r.examples };
    setTurns((t) => [...t, turn]);
    setText("");
  };

  return (
    <div className="flex min-h-[70vh] flex-col gap-4">
      <PageHeader title="Ask EVOLV" description="Questions about your own logged data, answered on this device with deterministic calculations. No AI service is used, and nothing you type leaves the app." />
      {!turns.length ? (
        <Card><CardBody>
          <p className="text-[13px] text-muted">Try:</p>
          <div className="mt-2 flex flex-wrap gap-2">{EXAMPLES.map((e) => <Button key={e} size="sm" variant="outline" className="h-auto min-h-8 max-w-full whitespace-normal py-1.5 text-left" onClick={() => ask(e)}>{e}</Button>)}</div>
        </CardBody></Card>
      ) : null}
      <ol className="space-y-4" aria-live="polite">
        {turns.map((t) => (
          <li key={t.id} className="space-y-2">
            <p className="ml-auto w-fit max-w-[85%] rounded-[12px] bg-accent px-3 py-2 text-[13.5px] text-accent-ink">{t.question}</p>
            <div className="max-w-[95%] rounded-[12px] border border-line bg-surface p-3 text-[13.5px]">
              {t.answer ? <AnswerBody a={t.answer} /> : null}
              {t.clarify ? (<><p>{t.clarify.message}</p><div className="mt-2 flex flex-wrap gap-2">{t.clarify.options.map((o) => <Button key={o} size="sm" variant="outline" onClick={() => ask(`${t.question} ${o}`)}>{o}</Button>)}</div></>) : null}
              {t.unsupported ? (<><p>{t.unsupported.message}</p><div className="mt-2 flex flex-wrap gap-2">{t.unsupported.examples.map((o) => <Button key={o} size="sm" variant="outline" onClick={() => ask(o)}>{o}</Button>)}</div></>) : null}
            </div>
          </li>
        ))}
      </ol>
      <div ref={endRef} />
      <form className="sticky bottom-[calc(env(safe-area-inset-bottom)+4.5rem)] mt-auto flex gap-2 rounded-[12px] border border-line bg-surface p-2 lg:bottom-4" onSubmit={(e) => { e.preventDefault(); ask(text); }}>
        <label htmlFor="ask" className="sr-only">Your question</label>
        <Input id="ask" value={text} onChange={(e) => setText(e.target.value)} placeholder="How much protein did I eat yesterday?" autoComplete="off" maxLength={300} />
        <Button type="submit" variant="primary" aria-label="Ask"><Send /></Button>
      </form>
    </div>
  );
}

function AnswerBody({ a }: { a: Answer }) {
  const dated = a.chart && a.chart.points.every((p) => isISODate(p.label));
  return (
    <div className="space-y-3">
      <p className={a.empty ? "text-muted" : undefined}>{a.text}</p>
      {a.chart && dated && a.chart.points.length > 1 ? (
        <DailyBars name="Value" unit={a.chart.unit} color="var(--accent)" height={160} data={a.chart.points.map((p) => ({ date: p.label, value: p.value }))} decimals={a.chart.unit === "kg" ? 1 : 0} />
      ) : null}
      {a.table ? (
        <div className="overflow-x-auto">
          <table className="w-full text-[12.5px]">
            <thead><tr>{a.table.columns.map((c) => <th key={c} scope="col" className="border-b border-line px-2 py-1 text-left font-medium text-muted">{c}</th>)}</tr></thead>
            <tbody>{a.table.rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} className="border-b border-line/50 px-2 py-1">{c}</td>)}</tr>)}</tbody>
          </table>
        </div>
      ) : null}
      {a.links.length ? <div className="flex flex-wrap gap-2">{a.links.map((l) => <Button key={l.href} size="sm" variant="ghost" asChild><Link href={l.href}>{l.label}</Link></Button>)}</div> : null}
    </div>
  );
}
