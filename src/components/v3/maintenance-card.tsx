"use client";
import * as React from "react";
import { usePersonalData } from "@/hooks/use-v3";
import { useAction } from "@/hooks/use-action";
import { updateProfile } from "@/lib/db/repos";
import { maintenanceSuggestion, observedMaintenance } from "@/lib/body/adaptive";
import { formatDay } from "@/lib/utils/dates";
import { fmt } from "@/lib/utils/format";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Callout, SkeletonPage } from "@/components/ui/feedback";

/**
 * Observed maintenance from the last 28 days of intake and weight. The
 * figure EVOLV uses changes only when the user confirms here; nothing is
 * ever applied automatically.
 */
export function MaintenanceCard() {
  const data = usePersonalData(60);
  const { run, busy } = useAction();
  const [confirm, setConfirm] = React.useState(false);
  if (!data) return <SkeletonPage />;
  const obs = observedMaintenance(data.assistant.nutrition, data.assistant.weights, data.today, 28);
  const s = maintenanceSuggestion(data.maintenanceInUse, obs);
  const e = obs.evidence;
  return (
    <Card>
      <CardHeader title="Maintenance estimate" description={`From your logged intake and weight trend, ${formatDay(obs.window.start, "d MMM")} – ${formatDay(obs.window.end, "d MMM")}.`} />
      <CardBody className="space-y-3 text-[13px]">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <div><p className="text-muted">You use</p><p className="text-[18px] font-semibold tabular-nums">{data.maintenanceInUse === null ? "—" : `${fmt(data.maintenanceInUse)} kcal`}</p></div>
          <div><p className="text-muted">Your data suggests</p><p className="text-[18px] font-semibold tabular-nums">{obs.kcal === null ? "—" : `${fmt(obs.kcal)} kcal`}</p>{obs.low !== null ? <p className="text-muted">{fmt(obs.low)}–{fmt(obs.high)}</p> : null}</div>
          <div><p className="text-muted">Difference</p><p className="text-[18px] font-semibold tabular-nums">{s.change === null ? "—" : `${s.change > 0 ? "+" : ""}${fmt(s.change)}`}</p><Badge tone={obs.confidence === "high" ? "good" : obs.confidence === "medium" ? "accent" : "warn"}>{obs.confidence} confidence</Badge></div>
        </div>
        <Callout tone={s.suggest ? "info" : "good"}>{s.reason}</Callout>
        <details>
          <summary className="cursor-pointer font-medium">Evidence and assumptions</summary>
          <ul className="mt-1.5 list-disc space-y-0.5 pl-5 text-muted">
            <li>{e.completeIntakeDays} complete food days, {e.partialDays} partial (excluded), {e.unloggedDays} not logged.</li>
            <li>{e.weighIns} weigh-ins{e.outliersExcluded ? `, ${e.outliersExcluded} outlier${e.outliersExcluded === 1 ? "" : "s"} excluded` : ""}.</li>
            {e.avgIntake !== null ? <li>Average intake on complete days: {fmt(e.avgIntake)} kcal.</li> : null}
            {e.kgPerWeek !== null ? <li>Weight trend {e.kgPerWeek > 0 ? "+" : ""}{e.kgPerWeek.toFixed(2)} kg/week{e.kgPerWeekRange ? ` (${e.kgPerWeekRange[0].toFixed(2)} to ${e.kgPerWeekRange[1].toFixed(2)})` : ""}.</li> : null}
            {obs.assumptions.map((a) => <li key={a}>{a}</li>)}
            {obs.limitations.map((a) => <li key={a}>{a}</li>)}
          </ul>
          <p className="mt-1.5 text-[12px] text-muted">{obs.method}</p>
        </details>
        {s.suggest && obs.kcal !== null ? <Button variant="outline" onClick={() => setConfirm(true)}>Review and use {fmt(obs.kcal)} kcal…</Button> : null}
      </CardBody>
      <ConfirmDialog open={confirm} onOpenChange={setConfirm} tone="primary" busy={busy}
        title={`Use ${fmt(obs.kcal ?? 0)} kcal as your maintenance?`}
        description="This changes the maintenance figure EVOLV uses for energy balance and the simulator. Your calorie targets stay the same; change them yourself under Targets if you want to. You can change this back at any time in your profile."
        confirmLabel="Use this estimate"
        onConfirm={async () => { await run(() => updateProfile({ maintenanceCaloriesOverride: obs.kcal }), "Maintenance updated."); setConfirm(false); }} />
    </Card>
  );
}
