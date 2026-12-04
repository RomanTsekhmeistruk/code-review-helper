/* IntentCard — the derived PR intent on the Overview tab: summary + confidence,
   in/out of scope, risk areas, missing context, sources, and (re-)derive. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Badge, Button, Card, SectionLabel, Skeleton } from "@devdigest/ui";
import { usePrIntent, useDeriveIntent } from "@/lib/hooks/intent";
import { CONFIDENCE_COLOR } from "./constants";
import { confidenceLevel, sourceLabel } from "./helpers";
import { s } from "./styles";

function Block({ title, items, none }: { title: string; items: string[]; none: string }) {
  return (
    <div>
      <div style={s.blockTitle}>{title}</div>
      {items.length > 0 ? (
        <ul style={s.list}>
          {items.map((it, i) => (
            <li key={i}>{it}</li>
          ))}
        </ul>
      ) : (
        <div style={s.none}>{none}</div>
      )}
    </div>
  );
}

export function IntentCard({ prId }: { prId: string | null | undefined }) {
  const t = useTranslations("prReview.intent");
  const { data: intent, isLoading, isError } = usePrIntent(prId);
  const derive = useDeriveIntent(prId);

  const actionLabel = derive.isPending ? t("deriving") : intent ? t("rederive") : t("derive");
  const action = (
    <Button
      kind="secondary"
      size="sm"
      icon="RefreshCw"
      disabled={derive.isPending}
      onClick={() => derive.mutate()}
    >
      {actionLabel}
    </Button>
  );
  const errorLine = (derive.isError || isError) && <div style={s.error}>{t("error")}</div>;

  return (
    <section>
      <SectionLabel icon="Target">{t("title")}</SectionLabel>
      <Card>
        {isLoading ? (
          <Skeleton />
        ) : !intent ? (
          <div>
            <div style={s.none}>{t("notDerived")}</div>
            <div style={s.actions}>
              {action}
              {errorLine}
            </div>
          </div>
        ) : (
          <>
            <div style={s.headerRow}>
              <Badge
                color={CONFIDENCE_COLOR[confidenceLevel(intent.confidence)].c}
                bg={CONFIDENCE_COLOR[confidenceLevel(intent.confidence)].bg}
              >
                {t("confidence", {
                  level: t(`level.${confidenceLevel(intent.confidence)}`),
                  value: Math.round(intent.confidence * 100),
                })}
              </Badge>
              {intent.stale && (
                <Badge color="var(--warn)" icon="AlertTriangle">
                  {t("stale")}
                </Badge>
              )}
            </div>
            <p style={s.summary}>{intent.summary}</p>
            <div style={s.grid}>
              <Block title={t("inScope")} items={intent.in_scope} none={t("none")} />
              <Block title={t("outOfScope")} items={intent.out_of_scope} none={t("none")} />
              <Block title={t("riskAreas")} items={intent.risk_areas} none={t("none")} />
            </div>
            {intent.missing_context.length > 0 && (
              <div style={s.warning} role="alert">
                <Block title={t("missingContext")} items={intent.missing_context} none={t("none")} />
              </div>
            )}
            {intent.sources.length > 0 && (
              <div style={s.sources} aria-label={t("sources")}>
                {intent.sources.map((src, i) => (
                  <span key={i}>{sourceLabel(src)}</span>
                ))}
              </div>
            )}
            <div style={s.actions}>
              {action}
              {errorLine}
            </div>
          </>
        )}
      </Card>
    </section>
  );
}
