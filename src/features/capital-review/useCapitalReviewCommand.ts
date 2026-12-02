"use client";
import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { supabase } from "../../lib/supabase/client";
import { capitalReviewError, type CapitalReceipt } from "./contracts";
import type { CapitalAttempt } from "./commands";
import { CAPITAL_REVIEW_KEY } from "./queries";

/** One frozen operation survives an ambiguous response; never allocate a new ID on Retry. */
export function useCapitalReviewCommand(scope: string) {
  const qc = useQueryClient(); const alive = useRef(true); const currentScope = useRef(scope); currentScope.current = scope;
  const inFlight = useRef(false); const attempt = useRef<CapitalAttempt | null>(null);
  const [busy, setBusy] = useState(false); const [uncertain, setUncertain] = useState(false);
  const [error, setError] = useState(""); const [receipt, setReceipt] = useState<CapitalReceipt | null>(null);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  async function send(create: () => CapitalAttempt) {
    if (inFlight.current || receipt) return;
    inFlight.current = true; setBusy(true); setError("");
    const issuedScope = scope;
    try {
      attempt.current ??= create();
      const saved = await attempt.current((name, args) => supabase().rpc(name, args));
      if (!alive.current || currentScope.current !== issuedScope) return;
      setReceipt(saved); setUncertain(false);
      // A confirmed save stays confirmed even if a subsequent refresh fails.
      void Promise.all([CAPITAL_REVIEW_KEY, ["work-order-by-id"], ["work-order-details"], ["work-order-pages"],
        ["portal-navigation-summary"], ["staff-work"], ["work-orders"]].map(queryKey => qc.invalidateQueries({ queryKey }))).catch(() => {});
    } catch (cause) {
      if (!alive.current || currentScope.current !== issuedScope) return;
      const failure = capitalReviewError(cause); setError(failure.message); setUncertain(failure.uncertain);
      if (!failure.uncertain) attempt.current = null;
    } finally {
      inFlight.current = false;
      if (alive.current && currentScope.current === issuedScope) setBusy(false);
    }
  }
  return { send, busy, uncertain, error, receipt };
}
