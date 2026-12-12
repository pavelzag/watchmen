"use client";

import { useMemo, useState } from "react";
import {
  AlertOctagon,
  ChevronDown,
  ChevronRight,
  CloudDownload,
  Copy,
  Check,
  Filter,
  Info,
  MessageSquare,
  Search,
  ShieldAlert,
  ShieldCheck,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import {
  KNOWN_ATTACK_VECTORS,
  groupRuntimeEventBursts,
  isProbeExposedOrError,
  type KnownAttackVectorId,
  type RuntimeEventBurst,
  type RuntimeRequestEvent,
  type RuntimeSecuritySeverity,
} from "@/lib/runtime-security";
import type { RuntimeLogSyncStateRecord } from "@/lib/runtime-security-store";
import { openCommandPalette } from "@/components/CommandPalette";

export type ThreatFilterState = {
  projectId: string;
  serviceOrHost: string;
  attackCategory: string;
  statusClass: "all" | "2xx" | "4xx" | "5xx";
  severity: string;
  country: string;
  search: string;
};

export const EMPTY_THREAT_FILTERS: ThreatFilterState = {
  projectId: "",
  serviceOrHost: "",
  attackCategory: "",
  statusClass: "all",
  severity: "",
  country: "",
  search: "",
};

const CATEGORY_COLORS: Record<string, { badge: string; bar: string; label: string }> = {
  rce_probe: { badge: "border-red-700/80 bg-red-950/50 text-red-300", bar: "bg-red-500", label: "RCE Probe" },
  sql_injection_probe: { badge: "border-red-700/80 bg-red-950/50 text-red-300", bar: "bg-red-400", label: "SQLi Probe" },
  path_traversal: { badge: "border-rose-700/80 bg-rose-950/50 text-rose-300", bar: "bg-rose-500", label: "Path Traversal" },
  spring_actuator_probe: { badge: "border-orange-700/80 bg-orange-950/50 text-orange-300", bar: "bg-orange-500", label: "Spring Actuator" },
  sensitive_file_probe: { badge: "border-amber-700/80 bg-amber-950/50 text-amber-300", bar: "bg-amber-400", label: "Secret / File Probe" },
  cms_exploit_probe: { badge: "border-amber-700/80 bg-amber-950/40 text-amber-200", bar: "bg-yellow-500", label: "CMS / VPN Exploit" },
  admin_path_probe: { badge: "border-orange-700/80 bg-orange-950/40 text-orange-200", bar: "bg-orange-400", label: "Admin Probe" },
  api_recon_probe: { badge: "border-sky-700/80 bg-sky-950/40 text-sky-300", bar: "bg-sky-400", label: "API / Config Recon" },
  scanner_user_agent: { badge: "border-violet-700/80 bg-violet-950/40 text-violet-300", bar: "bg-violet-400", label: "Scanner UA" },
  destructive_method: { badge: "border-pink-700/80 bg-pink-950/40 text-pink-300", bar: "bg-pink-400", label: "Destructive Method" },
  direct_ip_probe: { badge: "border-slate-700 bg-slate-900/60 text-slate-300", bar: "bg-slate-400", label: "Direct IP Scan" },
  contact_scraper: { badge: "border-cyan-800/70 bg-cyan-950/30 text-cyan-300", bar: "bg-cyan-400", label: "Contact Scraper" },
  other: { badge: "border-slate-700 bg-slate-900/60 text-slate-400", bar: "bg-slate-600", label: "Other 4xx/5xx" },
};

export function categoryStyle(category: KnownAttackVectorId | string | undefined) {
  if (!category) return CATEGORY_COLORS.other;
  return CATEGORY_COLORS[category] ?? {
    badge: "border-slate-700 bg-slate-900/60 text-slate-300",
    bar: "bg-slate-500",
    label: KNOWN_ATTACK_VECTORS[category as KnownAttackVectorId]?.label ?? category,
  };
}

export function applyThreatFilters(
  events: RuntimeRequestEvent[],
  filters: ThreatFilterState,
): RuntimeRequestEvent[] {
  const searchLower = filters.search.trim().toLowerCase();
  return events.filter((event) => {
    if (filters.projectId && event.projectId !== filters.projectId) return false;
    if (filters.serviceOrHost) {
      const target = filters.serviceOrHost;
      if (event.destinationService !== target && event.host !== target) return false;
    }
    if (filters.attackCategory) {
      if (filters.attackCategory === "other") {
        if (event.attackCategory) return false;
      } else if (event.attackCategory !== filters.attackCategory) {
        return false;
      }
    }
    if (filters.statusClass !== "all") {
      const code = event.statusCode;
      if (code === undefined) return false;
      if (filters.statusClass === "2xx" && (code < 200 || code >= 300)) return false;
      if (filters.statusClass === "4xx" && (code < 400 || code >= 500)) return false;
      if (filters.statusClass === "5xx" && code < 500) return false;
    }
    if (filters.severity && event.highestSeverity !== filters.severity) return false;
    if (filters.country && (event.sourceGeo?.country ?? "") !== filters.country) return false;
    if (searchLower) {
      const haystack = [
        event.path,
        event.host,
        event.destinationService,
        event.projectId,
        event.userAgent,
        event.sourceIp,
        event.attackCategory,
        ...(event.reasons ?? []),
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      if (!haystack.includes(searchLower)) return false;
    }
    return true;
  });
}

export function SuspiciousThreatOverview({
  events,
  bursts,
  syncStates,
  syncing,
  lookback,
  onLookbackChange,
  onSync,
  syncBanner,
  onDismissBanner,
}: {
  events: RuntimeRequestEvent[];
  bursts: RuntimeEventBurst[];
  syncStates: RuntimeLogSyncStateRecord[];
  syncing: boolean;
  lookback: "1h" | "24h" | "7d" | "14d";
  onLookbackChange: (next: "1h" | "24h" | "7d" | "14d") => void;
  onSync: () => void;
  syncBanner: string | null;
  onDismissBanner: () => void;
}) {
  const stats = useMemo(() => {
    let exposedOrError = 0;
    const hostCounts = new Map<string, number>();
    const catCounts = new Map<string, number>();

    for (const ev of events) {
      if (isProbeExposedOrError(ev)) exposedOrError += 1;
      const target = ev.host ?? ev.destinationService;
      if (target) hostCounts.set(target, (hostCounts.get(target) ?? 0) + 1);
      const cat = ev.attackCategory ?? "other";
      catCounts.set(cat, (catCounts.get(cat) ?? 0) + 1);
    }

    const topHost = [...hostCounts.entries()].sort((a, b) => b[1] - a[1])[0];
    const topCategory = [...catCounts.entries()].sort((a, b) => b[1] - a[1])[0];
    return { exposedOrError, topHost, topCategory };
  }, [events]);

  const excludedEntries = useMemo(() => {
    const items: Array<{ projectId: string; service: string }> = [];
    for (const st of syncStates) {
      for (const svc of st.excludedServices ?? []) {
        items.push({ projectId: st.projectId, service: svc });
      }
    }
    return items;
  }, [syncStates]);

  const lastSyncedText = useMemo(() => {
    if (syncStates.length === 0) return "Never synced";
    const latest = syncStates
      .map((s) => Date.parse(s.lastSyncedAt))
      .filter((n) => !Number.isNaN(n))
      .sort((a, b) => b - a)[0];
    if (!latest) return "Never synced";
    const diffSec = Math.max(0, Math.floor((Date.now() - latest) / 1000));
    if (diffSec < 60) return `Synced ${diffSec}s ago`;
    if (diffSec < 3600) return `Synced ${Math.floor(diffSec / 60)}m ago`;
    return `Synced ${Math.floor(diffSec / 3600)}h ago`;
  }, [syncStates]);

  const timeline = useMemo(() => buildTimelineBuckets(events), [events]);

  return (
    <div className="space-y-3 border-b border-slate-800/70 px-4 py-3">
      {/* Sync Controls Row */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[10px] font-bold uppercase tracking-widest text-slate-400">
            GCP Cloud Run Threat Feed
          </span>
          <span className="font-mono text-[10px] text-slate-600">· {lastSyncedText}</span>
          {syncStates.length > 0 && (
            <span className="font-mono text-[10px] text-slate-500">
              ({syncStates.map((s) => s.projectId).join(", ")})
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          <div className="flex items-center border border-slate-800 bg-black/40">
            {(["1h", "24h", "7d", "14d"] as const).map((win) => (
              <button
                key={win}
                type="button"
                onClick={() => onLookbackChange(win)}
                className={cn(
                  "h-7 px-2 text-[10px] font-bold uppercase tracking-widest transition-colors",
                  lookback === win
                    ? "bg-emerald-950/50 text-emerald-300"
                    : "text-slate-500 hover:text-slate-300",
                )}
              >
                {win}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={onSync}
            disabled={syncing}
            className="inline-flex h-7 items-center gap-1.5 border border-emerald-700/80 bg-emerald-950/40 px-3 text-[10px] font-bold uppercase tracking-widest text-emerald-300 transition-colors hover:border-emerald-500 hover:text-emerald-100 disabled:opacity-50"
          >
            <CloudDownload size={12} className={syncing ? "animate-pulse" : ""} />
            {syncing ? "Syncing Cloud Logs..." : "Sync Cloud Logs"}
          </button>
        </div>
      </div>

      {syncBanner && (
        <div className="flex items-center justify-between gap-2 border border-emerald-800/60 bg-emerald-950/20 px-3 py-1.5 text-[11px] text-emerald-300">
          <span>{syncBanner}</span>
          <button type="button" onClick={onDismissBanner} className="text-emerald-500 hover:text-emerald-200">
            <X size={12} />
          </button>
        </div>
      )}

      {excludedEntries.length > 0 && (
        <div className="flex items-center gap-2 border border-slate-800/80 bg-slate-950/50 px-3 py-1.5 text-[10px] text-slate-400">
          <Info size={12} className="shrink-0 text-sky-400" />
          <span>
            Cloud Logging excludes HTTP request logs for{" "}
            <span className="font-mono text-slate-200">
              {excludedEntries.map((e) => `${e.service} (${e.projectId})`).join(", ")}
            </span>{" "}
            (privacy exclusion). Only non-excluded services appear in the request feed.
          </span>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <div className="border border-slate-800/70 bg-black/40 px-3 py-2.5">
          <div className="text-[9px] font-bold uppercase tracking-widest text-slate-500">Suspicious Requests</div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="font-mono text-lg font-bold text-slate-100">{events.length.toLocaleString()}</span>
            <span className="text-[10px] text-slate-500">filtered events</span>
          </div>
        </div>

        <div className="border border-slate-800/70 bg-black/40 px-3 py-2.5">
          <div className="text-[9px] font-bold uppercase tracking-widest text-slate-500">Scanner Bursts</div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="font-mono text-lg font-bold text-amber-300">{bursts.length.toLocaleString()}</span>
            <span className="text-[10px] text-slate-500">grouped waves</span>
          </div>
        </div>

        <div
          className={cn(
            "border px-3 py-2.5",
            stats.exposedOrError > 0
              ? "border-red-700/80 bg-red-950/25"
              : "border-emerald-900/50 bg-emerald-950/10",
          )}
        >
          <div className="flex items-center gap-1.5 text-[9px] font-bold uppercase tracking-widest text-slate-400">
            {stats.exposedOrError > 0 ? (
              <AlertOctagon size={11} className="text-red-400" />
            ) : (
              <ShieldCheck size={11} className="text-emerald-400" />
            )}
            Probe 2xx / 5xx Hits
          </div>
          <div className="mt-1 flex items-baseline gap-2">
            <span
              className={cn(
                "font-mono text-lg font-bold",
                stats.exposedOrError > 0 ? "text-red-300" : "text-emerald-300",
              )}
            >
              {stats.exposedOrError.toLocaleString()}
            </span>
            <span className="text-[10px] text-slate-500">
              {stats.exposedOrError > 0 ? "Needs review!" : "All probes 404/405"}
            </span>
          </div>
        </div>

        <div className="border border-slate-800/70 bg-black/40 px-3 py-2.5">
          <div className="text-[9px] font-bold uppercase tracking-widest text-slate-500">Top Target &amp; Vector</div>
          <div className="mt-1 truncate font-mono text-xs font-bold text-slate-200">
            {stats.topHost ? `${stats.topHost[0]} (${stats.topHost[1]})` : "—"}
          </div>
          <div className="mt-0.5 truncate text-[10px] text-slate-500">
            {stats.topCategory
              ? `${categoryStyle(stats.topCategory[0]).label} · ${stats.topCategory[1]} hits`
              : "Sync logs to populate"}
          </div>
        </div>
      </div>

      {/* Stacked Activity Timeline Chart */}
      {timeline.buckets.length > 0 && (
        <div className="border border-slate-800/70 bg-black/35 p-3">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <span className="text-[9px] font-bold uppercase tracking-widest text-slate-500">
              Suspicious Activity Timeline ({timeline.granularity})
            </span>
            <div className="flex flex-wrap items-center gap-2.5">
              {timeline.categories.slice(0, 6).map((cat) => {
                const st = categoryStyle(cat);
                return (
                  <span key={cat} className="inline-flex items-center gap-1 text-[9px] uppercase tracking-wider text-slate-400">
                    <span className={cn("h-2 w-2", st.bar)} />
                    {st.label}
                  </span>
                );
              })}
            </div>
          </div>

          <div className="flex h-24 items-end gap-1 pt-2">
            {timeline.buckets.map((bucket) => {
              const heightPct = timeline.maxTotal > 0 ? Math.max(6, Math.round((bucket.total / timeline.maxTotal) * 100)) : 0;
              return (
                <div
                  key={bucket.key}
                  className="group relative flex h-full flex-1 flex-col justify-end"
                  title={`${bucket.label}: ${bucket.total} requests (${Object.entries(bucket.byCategory)
                    .map(([k, v]) => `${categoryStyle(k).label}: ${v}`)
                    .join(", ")})`}
                >
                  <div
                    className="flex w-full flex-col-reverse overflow-hidden border border-slate-800/40 bg-slate-900/30 transition-opacity group-hover:opacity-100"
                    style={{ height: `${bucket.total > 0 ? heightPct : 2}%` }}
                  >
                    {Object.entries(bucket.byCategory).map(([cat, count]) => {
                      const segPct = (count / Math.max(1, bucket.total)) * 100;
                      return (
                        <div
                          key={cat}
                          className={cn("w-full", categoryStyle(cat).bar)}
                          style={{ height: `${segPct}%` }}
                        />
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
          <div className="mt-1.5 flex items-center justify-between font-mono text-[9px] text-slate-600">
            <span>{timeline.buckets[0]?.label}</span>
            {timeline.buckets.length > 2 && (
              <span>{timeline.buckets[Math.floor(timeline.buckets.length / 2)]?.label}</span>
            )}
            <span>{timeline.buckets[timeline.buckets.length - 1]?.label}</span>
          </div>
        </div>
      )}
    </div>
  );
}

export function SuspiciousFilterBar({
  events,
  filters,
  onChange,
}: {
  events: RuntimeRequestEvent[];
  filters: ThreatFilterState;
  onChange: (next: ThreatFilterState) => void;
}) {
  const options = useMemo(() => {
    const projects = new Set<string>();
    const targets = new Set<string>();
    const categories = new Set<string>();
    const countries = new Set<string>();

    for (const e of events) {
      if (e.projectId) projects.add(e.projectId);
      if (e.host) targets.add(e.host);
      if (e.destinationService) targets.add(e.destinationService);
      categories.add(e.attackCategory ?? "other");
      if (e.sourceGeo?.country) countries.add(e.sourceGeo.country);
    }

    return {
      projects: [...projects].sort(),
      targets: [...targets].sort(),
      categories: [...categories].sort(),
      countries: [...countries].sort(),
    };
  }, [events]);

  const hasActive =
    Boolean(filters.projectId)
    || Boolean(filters.serviceOrHost)
    || Boolean(filters.attackCategory)
    || filters.statusClass !== "all"
    || Boolean(filters.severity)
    || Boolean(filters.country)
    || Boolean(filters.search.trim());

  return (
    <div className="mb-3 flex flex-wrap items-center gap-2 border border-slate-800/70 bg-black/30 px-3 py-2">
      <Filter size={12} className="text-slate-500" />

      <div className="relative flex-1 min-w-[160px] max-w-[260px]">
        <Search size={11} className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-slate-600" />
        <input
          value={filters.search}
          onChange={(e) => onChange({ ...filters, search: e.target.value })}
          placeholder="Search path, host, UA..."
          className="h-7 w-full border border-slate-800 bg-black/50 pl-6 pr-2 font-mono text-[11px] text-slate-200 placeholder:text-slate-600 focus:border-emerald-700 focus:outline-none"
        />
      </div>

      {options.projects.length > 0 && (
        <select
          value={filters.projectId}
          onChange={(e) => onChange({ ...filters, projectId: e.target.value })}
          className="h-7 border border-slate-800 bg-black/50 px-2 text-[10px] text-slate-300 focus:border-emerald-700 focus:outline-none"
        >
          <option value="">All projects</option>
          {options.projects.map((p) => (
            <option key={p} value={p}>{p}</option>
          ))}
        </select>
      )}

      {options.targets.length > 0 && (
        <select
          value={filters.serviceOrHost}
          onChange={(e) => onChange({ ...filters, serviceOrHost: e.target.value })}
          className="h-7 border border-slate-800 bg-black/50 px-2 text-[10px] text-slate-300 focus:border-emerald-700 focus:outline-none"
        >
          <option value="">All hosts / services</option>
          {options.targets.map((t) => (
            <option key={t} value={t}>{t}</option>
          ))}
        </select>
      )}

      <select
        value={filters.attackCategory}
        onChange={(e) => onChange({ ...filters, attackCategory: e.target.value })}
        className="h-7 border border-slate-800 bg-black/50 px-2 text-[10px] text-slate-300 focus:border-emerald-700 focus:outline-none"
      >
        <option value="">All attack vectors</option>
        {options.categories.map((c) => (
          <option key={c} value={c}>{categoryStyle(c).label}</option>
        ))}
      </select>

      <div className="flex items-center border border-slate-800 bg-black/50">
        {(["all", "2xx", "4xx", "5xx"] as const).map((cls) => (
          <button
            key={cls}
            type="button"
            onClick={() => onChange({ ...filters, statusClass: cls })}
            className={cn(
              "h-7 px-2 font-mono text-[10px] font-bold uppercase transition-colors",
              filters.statusClass === cls
                ? cls === "2xx" || cls === "5xx"
                  ? "bg-red-950/50 text-red-300"
                  : "bg-emerald-950/50 text-emerald-300"
                : "text-slate-500 hover:text-slate-300",
            )}
          >
            {cls}
          </button>
        ))}
      </div>

      <select
        value={filters.severity}
        onChange={(e) => onChange({ ...filters, severity: e.target.value })}
        className="h-7 border border-slate-800 bg-black/50 px-2 text-[10px] text-slate-300 focus:border-emerald-700 focus:outline-none"
      >
        <option value="">All severities</option>
        {(["critical", "high", "medium", "low"] as RuntimeSecuritySeverity[]).map((sev) => (
          <option key={sev} value={sev}>{sev}</option>
        ))}
      </select>

      {options.countries.length > 0 && (
        <select
          value={filters.country}
          onChange={(e) => onChange({ ...filters, country: e.target.value })}
          className="h-7 border border-slate-800 bg-black/50 px-2 text-[10px] text-slate-300 focus:border-emerald-700 focus:outline-none"
        >
          <option value="">All countries</option>
          {options.countries.map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>
      )}

      {hasActive && (
        <button
          type="button"
          onClick={() => onChange(EMPTY_THREAT_FILTERS)}
          className="ml-auto inline-flex h-7 items-center gap-1 border border-slate-800 px-2 text-[10px] font-bold uppercase tracking-widest text-slate-400 hover:text-slate-100"
        >
          <X size={11} />
          Reset
        </button>
      )}
    </div>
  );
}

export function SuspiciousBurstsList({
  bursts,
  onSelectEvent,
}: {
  bursts: RuntimeEventBurst[];
  onSelectEvent: (event: RuntimeRequestEvent) => void;
}) {
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());

  const toggle = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  if (bursts.length === 0) {
    return (
      <div className="border border-slate-800/70 px-4 py-10 text-center">
        <div className="text-[11px] font-bold uppercase tracking-widest text-slate-500">
          No suspicious request bursts recorded
        </div>
        <div className="mt-1 text-xs text-slate-600">
          Click <span className="font-mono text-emerald-400">Sync Cloud Logs</span> above to pull Cloud Run probes across your GCP projects.
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {bursts.map((burst) => {
        const expanded = expandedIds.has(burst.id);
        const cat = categoryStyle(burst.attackCategory);
        const statusSummary = Object.entries(burst.statusCounts)
          .sort((a, b) => b[1] - a[1])
          .map(([code, n]) => `${n}×${code}`)
          .join(" · ");
        const durationLabel =
          burst.durationMs < 1000
            ? "<1s"
            : burst.durationMs < 60_000
              ? `${Math.round(burst.durationMs / 1000)}s`
              : `${Math.round(burst.durationMs / 60_000)}m`;

        return (
          <div
            key={burst.id}
            className={cn(
              "border transition-colors",
              burst.exposedOrErrorCount > 0
                ? "border-red-700/80 bg-red-950/15"
                : "border-slate-800/80 bg-black/35",
            )}
          >
            <div className="flex flex-wrap items-center gap-2.5 px-3 py-2.5">
              <button
                type="button"
                onClick={() => toggle(burst.id)}
                className="flex min-w-0 flex-1 flex-wrap items-center gap-2.5 text-left"
              >
                <span className="text-slate-500">
                  {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                </span>

                <span className={cn("border px-2 py-0.5 text-[9px] font-bold uppercase tracking-widest", cat.badge)}>
                  {cat.label}
                </span>

                {burst.exposedOrErrorCount > 0 && (
                  <span className="border border-red-600 bg-red-950/70 px-2 py-0.5 text-[9px] font-bold uppercase tracking-widest text-red-200">
                    {burst.exposedOrErrorCount} Critical Hit
                  </span>
                )}

                <span className="font-mono text-xs font-bold text-slate-100">
                  {burst.host ?? burst.service ?? "unknown target"}
                </span>

                {(burst.projectId || burst.service) && (
                  <span className="font-mono text-[10px] text-slate-500">
                    {[burst.projectId, burst.service].filter(Boolean).join(" / ")}
                  </span>
                )}

                <span className="border border-slate-800 bg-slate-950 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-300">
                  {burst.count} {burst.count === 1 ? "req" : "reqs"} · {durationLabel}
                </span>

                {statusSummary && (
                  <span className="font-mono text-[10px] text-slate-400">{statusSummary}</span>
                )}

                {burst.country && (
                  <span className="border border-emerald-800/70 bg-emerald-950/30 px-1.5 py-0.5 font-mono text-[10px] font-bold text-emerald-300">
                    {burst.country}
                  </span>
                )}

                {burst.isProxiedIp && (
                  <span
                    className="border border-slate-800 bg-slate-950 px-1.5 py-0.5 text-[9px] uppercase tracking-wider text-slate-500"
                    title="Cloud Run saw GCP Regional ALB proxy IPv6"
                  >
                    ALB proxy
                  </span>
                )}

                <span className="ml-auto font-mono text-[10px] text-slate-500">
                  {formatShortDateTime(burst.lastTs)}
                </span>
              </button>

              <button
                type="button"
                onClick={() =>
                  openCommandPalette(
                    `Investigate this suspicious ${cat.label} burst on ${burst.host ?? burst.service ?? "our service"} (${burst.count} requests, statuses: ${statusSummary}, country: ${burst.country ?? "unknown"}, UA: ${burst.userAgent ?? "unknown"}, sample paths: ${burst.samplePaths.join(", ")}). Assess risk and whether anything was exposed.`,
                  )
                }
                className="inline-flex items-center gap-1 border border-violet-800/70 bg-violet-950/20 px-2 py-1 text-[9px] font-bold uppercase tracking-widest text-violet-300 hover:border-violet-600 hover:text-violet-100"
                title="Investigate burst with Watchmen AI"
              >
                <MessageSquare size={10} />
                Investigate
              </button>
            </div>

            {/* Preview strip */}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-slate-900/80 px-9 py-1.5 text-[10px] text-slate-500">
              <span className="truncate font-mono text-slate-400">
                Paths: {burst.samplePaths.slice(0, 4).join(", ")}
                {burst.count > burst.samplePaths.length ? ` (+${burst.count - burst.samplePaths.length} more)` : ""}
              </span>
              {burst.userAgent && (
                <span className="ml-auto max-w-[360px] truncate font-mono text-slate-600" title={burst.userAgent}>
                  UA: {burst.userAgent}
                </span>
              )}
            </div>

            {expanded && (
              <div className="border-t border-slate-800/70 bg-black/50">
                <div className="max-h-72 overflow-y-auto divide-y divide-slate-900">
                  {burst.events.slice(0, 100).map((ev) => (
                    <button
                      key={ev.id}
                      type="button"
                      onClick={() => onSelectEvent(ev)}
                      className="grid w-full grid-cols-[90px_54px_1fr_54px_160px] items-center gap-2 px-4 py-1.5 text-left font-mono text-[11px] transition-colors hover:bg-slate-900/50"
                    >
                      <span className="text-slate-500">{formatShortTime(ev.ts)}</span>
                      <span className="font-bold text-emerald-300">{ev.method ?? "GET"}</span>
                      <span className="truncate text-slate-300">{ev.path ?? "/"}</span>
                      <span
                        className={cn(
                          "font-bold",
                          ev.statusCode !== undefined && ev.statusCode >= 500
                            ? "text-red-400"
                            : ev.statusCode !== undefined && ev.statusCode >= 200 && ev.statusCode < 300
                              ? "text-amber-300"
                              : "text-slate-400",
                        )}
                      >
                        {ev.statusCode ?? "-"}
                      </span>
                      <span className="truncate text-[10px] text-slate-500">{ev.sourceIp ?? "-"}</span>
                    </button>
                  ))}
                  {burst.events.length > 100 && (
                    <div className="px-4 py-2 text-center font-mono text-[10px] text-slate-600">
                      Showing first 100 of {burst.events.length} events in this burst
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

const ALB_TERRAFORM_SNIPPET = `resource "google_compute_region_backend_service" "site" {
  # ...
  log_config {
    enable      = true
    sample_rate = 1.0
  }
}`;

export function AlbProxyInfoCallout({ sourceIp }: { sourceIp?: string }) {
  const [copied, setCopied] = useState(false);

  const copySnippet = () => {
    navigator.clipboard?.writeText(ALB_TERRAFORM_SNIPPET).catch(() => undefined);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="border border-sky-800/60 bg-sky-950/20 p-3 text-[11px] text-sky-200">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-widest text-sky-300">
          <ShieldAlert size={12} />
          GCP ALB Proxy IPv6 Detected ({sourceIp ?? "fda3:..."})
        </span>
        <button
          type="button"
          onClick={copySnippet}
          className="inline-flex items-center gap-1 border border-sky-700/70 px-2 py-0.5 text-[9px] font-bold uppercase tracking-widest text-sky-300 hover:bg-sky-900/40"
        >
          {copied ? <Check size={10} /> : <Copy size={10} />}
          {copied ? "Copied" : "Copy Terraform"}
        </button>
      </div>
      <p className="mt-1.5 text-[11px] text-slate-400">
        Cloud Run request logs record the Regional External ALB&apos;s internal proxy IPv6 rather than the caller&apos;s real IP. Enable{" "}
        <code className="text-sky-300">log_config</code> on the backend service to log real client IPs:
      </p>
      <pre className="mt-2 overflow-x-auto border border-slate-800 bg-black/60 p-2 font-mono text-[10px] text-emerald-300">
        {ALB_TERRAFORM_SNIPPET}
      </pre>
    </div>
  );
}

function buildTimelineBuckets(events: RuntimeRequestEvent[]) {
  if (events.length === 0) {
    return { buckets: [], maxTotal: 0, granularity: "hourly", categories: [] as string[] };
  }

  const timestamps = events.map((e) => Date.parse(e.ts)).filter((n) => !Number.isNaN(n));
  if (timestamps.length === 0) {
    return { buckets: [], maxTotal: 0, granularity: "hourly", categories: [] as string[] };
  }

  const minTs = Math.min(...timestamps);
  const maxTs = Math.max(...timestamps);
  const spanMs = Math.max(maxTs - minTs, 60 * 60 * 1000);
  const useDaily = spanMs > 48 * 60 * 60 * 1000;
  const stepMs = useDaily ? 24 * 60 * 60 * 1000 : 60 * 60 * 1000;

  const startBucket = Math.floor(minTs / stepMs) * stepMs;
  const endBucket = Math.floor(maxTs / stepMs) * stepMs;
  const bucketMap = new Map<number, { key: string; label: string; total: number; byCategory: Record<string, number> }>();

  const maxSlots = 36;
  const effectiveStep = Math.ceil((endBucket - startBucket + stepMs) / stepMs) > maxSlots
    ? Math.ceil((endBucket - startBucket + stepMs) / maxSlots / stepMs) * stepMs
    : stepMs;

  for (let t = startBucket; t <= endBucket; t += effectiveStep) {
    const d = new Date(t);
    const label = useDaily
      ? d.toLocaleDateString(undefined, { month: "short", day: "numeric" })
      : d.toLocaleTimeString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
    bucketMap.set(t, { key: String(t), label, total: 0, byCategory: {} });
  }

  const catTotals = new Map<string, number>();
  for (const ev of events) {
    const ms = Date.parse(ev.ts);
    if (Number.isNaN(ms)) continue;
    const slot = startBucket + Math.floor((ms - startBucket) / effectiveStep) * effectiveStep;
    const bucket = bucketMap.get(slot);
    if (!bucket) continue;
    const cat = ev.attackCategory ?? "other";
    bucket.total += 1;
    bucket.byCategory[cat] = (bucket.byCategory[cat] ?? 0) + 1;
    catTotals.set(cat, (catTotals.get(cat) ?? 0) + 1);
  }

  const buckets = [...bucketMap.values()];
  const maxTotal = buckets.reduce((m, b) => Math.max(m, b.total), 0);
  const categories = [...catTotals.entries()].sort((a, b) => b[1] - a[1]).map(([c]) => c);

  return {
    buckets,
    maxTotal,
    granularity: useDaily ? "daily" : "hourly",
    categories,
  };
}

function formatShortDateTime(ts: string): string {
  const date = new Date(ts);
  if (Number.isNaN(date.getTime())) return ts;
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function formatShortTime(ts: string): string {
  const date = new Date(ts);
  if (Number.isNaN(date.getTime())) return ts;
  return date.toLocaleTimeString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}
