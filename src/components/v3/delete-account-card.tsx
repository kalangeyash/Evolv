"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { useAuth, signOut } from "@/components/auth/auth-provider";
import { exportBackupNow } from "@/components/backup-banner";
import { useAction } from "@/hooks/use-action";
import { ACCOUNT_DELETE_PHRASE, deleteAccount } from "@/lib/db/repos-v3";
import { clearLocalAccountData } from "@/lib/offline/local-data";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/input";

/**
 * Permanent account deletion: export first, type the phrase, confirm.
 * The database function deletes the auth user, and every owned row goes
 * with it through cascading foreign keys; this device's local copies
 * (workout draft, offline queue) are removed too.
 */
export function DeleteAccountCard() {
  const { user } = useAuth();
  const router = useRouter();
  const { run, busy } = useAction();
  const [phrase, setPhrase] = React.useState("");
  const [exported, setExported] = React.useState(false);
  const [open, setOpen] = React.useState(false);
  const matches = phrase === ACCOUNT_DELETE_PHRASE;
  return (
    <Card className="lg:col-span-2">
      <CardHeader title="Delete account" description="Permanently removes your account and every record in it: food, workouts, body data, Apple Health samples, goals, recipes, habits and settings. This cannot be undone." />
      <CardBody className="space-y-3 text-[13.5px]">
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" disabled={busy} onClick={async () => { const r = await run(exportBackupNow, "Backup downloaded"); if (r.ok) setExported(true); }}>1. Download a backup first</Button>
          {exported ? <span className="text-good">Backup downloaded.</span> : <span className="text-muted">Recommended. You can restore it into a new account later.</span>}
        </div>
        <Field label={`2. Type ${ACCOUNT_DELETE_PHRASE} to confirm`} htmlFor="del-phrase"><Input id="del-phrase" autoComplete="off" value={phrase} onChange={(e) => setPhrase(e.target.value)} /></Field>
        <Button variant="danger" disabled={!matches || busy} onClick={() => setOpen(true)}>3. Delete my account</Button>
      </CardBody>
      <ConfirmDialog open={open} onOpenChange={setOpen} busy={busy} title="Delete your account permanently?" confirmLabel="Delete everything"
        description={exported ? "All of your data will be deleted from the cloud and from this device." : "You have not downloaded a backup in this session. All of your data will be deleted from the cloud and from this device."}
        onConfirm={async () => {
          const uid = user?.id;
          const r = await run(() => deleteAccount(phrase));
          setOpen(false);
          if (!r.ok) return;
          if (uid) await clearLocalAccountData(uid);
          await signOut("local").catch(() => undefined);
          router.replace("/login/");
        }} />
    </Card>
  );
}
