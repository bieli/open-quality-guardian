import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useParams } from "react-router-dom";
import { api } from "../api";
import { formatEffectivity, useProjectConfig } from "../ConfigContext";
import { QualityRing } from "../components/Bits";
import { Btn, Field } from "../components/ui";
import { concept } from "../concepts";
import type { Artifact, BomItem, ConfigCompare, ConfigRule, ProductConfiguration, Variant } from "../types";

/** The first failure among a card's mutations, e.g. a 409 for a duplicate key. */
function MutationErrors({ of }: { of: { error: Error | null }[] }) {
  const error = of.find((m) => m.error)?.error;
  return error ? <p className="error small">{error.message}</p> : null;
}

export function ConfigurationsPage() {
  const { id } = useParams();
  const qc = useQueryClient();
  const cfg = useProjectConfig();
  const dict = useQuery({ queryKey: ["dictionary", id], queryFn: () => api.dictionary(id!), enabled: !!id });
  const arts = useQuery({ queryKey: ["arts", id, "150"], queryFn: () => api.artifacts(id!), enabled: !!id });
  const bom = useQuery({ queryKey: ["bom", id, "150"], queryFn: () => api.bom(id!), enabled: !!id });
  const variants = dict.data?.variants || [];
  const configs = dict.data?.configurations || [];
  const rules = dict.data?.rules || [];
  const [left, setLeft] = useState("");
  const [right, setRight] = useState("");
  const compare = useQuery({
    queryKey: ["compare", id, left, right],
    queryFn: () => api.compareConfigurations(id!, left, right),
    enabled: !!id && !!left && !!right && left !== right,
  });

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["dictionary", id] });
    qc.invalidateQueries({ queryKey: ["arts", id] });
    qc.invalidateQueries({ queryKey: ["bom", id] });
    qc.invalidateQueries({ queryKey: ["quality", id] });
  };

  useEffect(() => {
    if (!left && configs[0]) setLeft(configs[0].id);
    if (!right && (configs[1]?.id || configs[0]?.id)) setRight(configs[1]?.id || configs[0]?.id);
  }, [configs, left, right]);

  return (
    <div className="stack">
      <div className="topbar">
        <div>
          <div className="eyebrow">Configuration dictionary</div>
          <h1>One filter for the whole thread</h1>
          <p className="muted small">
            Variants and named SKUs resolve the 150% definition down to a 100% product. Requirements, BOM lines and
            tests that carry effectivity disappear together — quality is scored for the configuration you are looking at.
          </p>
        </div>
        <div className="small muted">
          Active: {cfg.mode === "150" ? "150% (all variants)" : cfg.activeConfig?.name || "pick a SKU"}
        </div>
      </div>

      <div className="two">
        <DictionaryCard projectId={id!} variants={variants} onChange={refresh} />
        <NamedConfigsCard projectId={id!} variants={variants} configs={configs} onChange={refresh} />
      </div>

      <div className="two">
        <RulesCard projectId={id!} rules={rules} variants={variants} configs={configs} onChange={refresh} />
        <ImportRequirementsCard projectId={id!} onChange={refresh} />
      </div>

      <EffectivityTable projectId={id!} variants={variants} artifacts={arts.data || []} bom={bom.data || []} onChange={refresh} />

      <div className="card">
        <div className="eyebrow">Compare configured structures</div>
        <div className="btn-row" style={{ margin: "12px 0" }}>
          <select value={left} onChange={(e) => setLeft(e.target.value)} style={{ maxWidth: 280 }}>
            {configs.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <span className="muted">vs</span>
          <select value={right} onChange={(e) => setRight(e.target.value)} style={{ maxWidth: 280 }}>
            {configs.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
        {compare.data && <CompareView data={compare.data} />}
      </div>
    </div>
  );
}

function RulesCard({
  projectId,
  rules,
  variants,
  configs,
  onChange,
}: {
  projectId: string;
  rules: ConfigRule[];
  variants: Variant[];
  configs: ProductConfiguration[];
  onChange: () => void;
}) {
  const [form, setForm] = useState({ name: "", rule_type: "exclude", when_dim: "", when_val: "", then_dim: "", then_val: "" });
  // Variants usually arrive after mount, and a dimension change leaves the old value behind: always resolve
  // to what the selects actually display (a known dimension, and a value that belongs to it).
  const dimOr = (dim: string, fallback: number) =>
    variants.some((v) => v.key === dim) ? dim : (variants[fallback] || variants[0])?.key || "";
  const valuesOf = (dim: string) => variants.find((v) => v.key === dim)?.values || [];
  const valOr = (dim: string, val: string) => (valuesOf(dim).some((v) => v.key === val) ? val : valuesOf(dim)[0]?.key || "");
  const whenDim = dimOr(form.when_dim, 0);
  const whenVal = valOr(whenDim, form.when_val);
  const thenDim = dimOr(form.then_dim, 1);
  const thenVal = valOr(thenDim, form.then_val);
  const add = useMutation({
    mutationFn: () =>
      api.createConfigRule(projectId, {
        name: form.name,
        rule_type: form.rule_type,
        when_expr: { [whenDim]: [whenVal] },
        then_expr: { [thenDim]: [thenVal] },
        description: `${form.rule_type} ${thenDim}=${thenVal} when ${whenDim}=${whenVal}`,
      }),
    onSuccess: onChange,
  });
  const remove = useMutation({
    mutationFn: (rid: string) => api.deleteConfigRule(projectId, rid),
    onSuccess: onChange,
  });
  const [checkId, setCheckId] = useState(configs[0]?.id || "");
  const validate = useQuery({
    queryKey: ["validate", projectId, checkId],
    queryFn: () => api.validateConfig(projectId, checkId),
    enabled: !!checkId,
  });
  useEffect(() => {
    if (!checkId && configs[0]) setCheckId(configs[0].id);
  }, [configs, checkId]);

  return (
    <div className="card">
      <div className="eyebrow">Configuration rules</div>
      <h2 className="serif" style={{ marginTop: 8, fontSize: 24 }}>
        Include / exclude
      </h2>
      {rules.map((r) => (
        <div key={r.id} className="tree-item" style={{ cursor: "default" }}>
          <strong>{r.name}</strong>
          <div className="small muted">
            {r.rule_type} · when {JSON.stringify(r.when_expr)} → {JSON.stringify(r.then_expr)}
          </div>
          <Btn kind="ghost" onClick={() => remove.mutate(r.id)}>
            Remove
          </Btn>
        </div>
      ))}
      {!rules.length && <p className="small muted">No rules yet. Example: Home excludes LiDAR.</p>}
      <form
        className="form-grid"
        style={{ marginTop: 12 }}
        onSubmit={(e) => {
          e.preventDefault();
          add.mutate();
        }}
      >
        <Field label="Rule name">
          <input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Home excludes LiDAR" />
        </Field>
        <Field label="Type">
          <select value={form.rule_type} onChange={(e) => setForm({ ...form, rule_type: e.target.value })}>
            <option value="exclude">exclude</option>
            <option value="require">require</option>
          </select>
        </Field>
        <Field label="When dimension / value">
          <div className="btn-row">
            <select value={whenDim} onChange={(e) => setForm({ ...form, when_dim: e.target.value })}>
              {variants.map((v) => (
                <option key={v.id} value={v.key}>
                  {v.name}
                </option>
              ))}
            </select>
            <select value={whenVal} onChange={(e) => setForm({ ...form, when_val: e.target.value })}>
              {valuesOf(whenDim).map((val) => (
                <option key={val.id} value={val.key}>
                  {val.name}
                </option>
              ))}
            </select>
          </div>
        </Field>
        <Field label="Then dimension / value">
          <div className="btn-row">
            <select value={thenDim} onChange={(e) => setForm({ ...form, then_dim: e.target.value })}>
              {variants.map((v) => (
                <option key={v.id} value={v.key}>
                  {v.name}
                </option>
              ))}
            </select>
            <select value={thenVal} onChange={(e) => setForm({ ...form, then_val: e.target.value })}>
              {valuesOf(thenDim).map((val) => (
                <option key={val.id} value={val.key}>
                  {val.name}
                </option>
              ))}
            </select>
          </div>
        </Field>
        <Btn type="submit" disabled={add.isPending}>
          Add rule
        </Btn>
      </form>
      <MutationErrors of={[add, remove]} />
      <div style={{ marginTop: 16 }}>
        <div className="eyebrow">Validate SKU</div>
        <select value={checkId} onChange={(e) => setCheckId(e.target.value)} style={{ marginTop: 8 }}>
          {configs.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        {validate.data && (
          <p className={`small ${validate.data.ok ? "muted" : "error"}`} style={{ marginTop: 8 }}>
            {validate.data.ok
              ? "No rule violations."
              : validate.data.violations.map((v) => v.detail).join(" · ")}
          </p>
        )}
      </div>
    </div>
  );
}

function ImportRequirementsCard({ projectId, onChange }: { projectId: string; onChange: () => void }) {
  const [text, setText] = useState("identifier,title,description,owner\nREQ-100,New endurance,90 min runtime,Power\n");
  const mut = useMutation({
    mutationFn: () => {
      const lines = text
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      if (lines.length < 2) throw new Error("Need a header row and at least one data row");
      const headers = lines[0].split(",").map((h) => h.trim().toLowerCase());
      const idx = (name: string) => headers.indexOf(name);
      const rows = lines.slice(1).map((line) => {
        const cols = line.split(",").map((c) => c.trim());
        return {
          identifier: cols[idx("identifier")] || cols[0],
          title: cols[idx("title")] || cols[1] || "",
          description: cols[idx("description")] || "",
          owner: cols[idx("owner")] || "",
          kind: cols[idx("kind")] || "requirement",
          domain: cols[idx("domain")] || "system",
          v_node_key: cols[idx("v_node_key")] || "system_req",
        };
      });
      return api.importRequirements(projectId, rows);
    },
    onSuccess: onChange,
  });
  return (
    <div className="card">
      <div className="eyebrow">Import</div>
      <h2 className="serif" style={{ marginTop: 8, fontSize: 24 }}>
        CSV requirements
      </h2>
      <p className="small muted">Paste CSV with columns identifier, title, description, owner (optional kind, domain).</p>
      <textarea rows={8} value={text} onChange={(e) => setText(e.target.value)} className="mono" style={{ fontSize: 12 }} />
      <div className="btn-row" style={{ marginTop: 10 }}>
        <Btn onClick={() => mut.mutate()} disabled={mut.isPending}>
          {mut.isPending ? "Importing…" : "Import requirements"}
        </Btn>
        {mut.isSuccess && <span className="small muted">Imported {mut.data.created} rows</span>}
        {mut.error && <span className="error small">{(mut.error as Error).message}</span>}
      </div>
    </div>
  );
}

function DictionaryCard({
  projectId,
  variants,
  onChange,
}: {
  projectId: string;
  variants: Variant[];
  onChange: () => void;
}) {
  const [form, setForm] = useState({ key: "", name: "", values: "home, pro" });
  const add = useMutation({
    mutationFn: () =>
      api.createVariant(projectId, {
        key: form.key,
        name: form.name,
        values: form.values
          .split(",")
          .map((v) => v.trim())
          .filter(Boolean)
          .map((v, i) => ({ key: v.toLowerCase().replace(/\s+/g, "-"), name: v, sort_order: i })),
      }),
    onSuccess: () => {
      setForm({ key: "", name: "", values: "" });
      onChange();
    },
  });
  const addValue = useMutation({
    mutationFn: ({ vid, name }: { vid: string; name: string }) =>
      api.createVariantValue(projectId, vid, { key: name.toLowerCase().replace(/\s+/g, "-"), name }),
    onSuccess: onChange,
  });
  const remove = useMutation({
    mutationFn: (vid: string) => api.deleteVariant(projectId, vid),
    onSuccess: onChange,
  });
  return (
    <div className="card">
      <div className="eyebrow">Variability dictionary</div>
      <h2 className="serif" style={{ marginTop: 8, fontSize: 24 }}>
        Variants
      </h2>
      {variants.map((v) => (
        <div key={v.id} className="tree-item" style={{ cursor: "default" }}>
          <div className="id">{v.key}</div>
          <strong>{v.name}</strong>
          <div className="chip-row" style={{ marginTop: 8 }}>
            {v.values.map((val) => (
              <span key={val.id} className="chip">
                {val.name}
              </span>
            ))}
          </div>
          <div className="btn-row" style={{ marginTop: 8 }}>
            <Btn
              kind="ghost"
              onClick={() => {
                const name = window.prompt(`Add a value to ${v.name}`);
                if (name) addValue.mutate({ vid: v.id, name });
              }}
            >
              Add value
            </Btn>
            <Btn kind="ghost" onClick={() => remove.mutate(v.id)}>
              Remove
            </Btn>
          </div>
        </div>
      ))}
      <form
        className="form-grid"
        style={{ marginTop: 16 }}
        onSubmit={(e) => {
          e.preventDefault();
          add.mutate();
        }}
      >
        <Field label="New variant key">
          <input className="mono" required value={form.key} onChange={(e) => setForm({ ...form, key: e.target.value })} placeholder="sku" />
        </Field>
        <Field label="Name">
          <input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="SKU" />
        </Field>
        <Field label="Values (comma-separated)">
          <input value={form.values} onChange={(e) => setForm({ ...form, values: e.target.value })} />
        </Field>
        <Btn type="submit" disabled={add.isPending}>
          Add variant
        </Btn>
      </form>
      <MutationErrors of={[add, addValue, remove]} />
    </div>
  );
}

function NamedConfigsCard({
  projectId,
  variants,
  configs,
  onChange,
}: {
  projectId: string;
  variants: Variant[];
  configs: ProductConfiguration[];
  onChange: () => void;
}) {
  const blankSel = Object.fromEntries(variants.map((v) => [v.key, v.values[0]?.key || ""]));
  const [form, setForm] = useState({ key: "", name: "", selection: blankSel });
  useEffect(() => {
    setForm((f) => ({ ...f, selection: { ...blankSel, ...f.selection } }));
  }, [variants.length]);
  const add = useMutation({
    mutationFn: () => api.createConfiguration(projectId, form),
    onSuccess: () => {
      setForm({ key: "", name: "", selection: blankSel });
      onChange();
    },
  });
  const patch = useMutation({
    mutationFn: ({ cid, selection }: { cid: string; selection: Record<string, string> }) =>
      api.updateConfiguration(projectId, cid, { selection }),
    onSuccess: onChange,
  });
  const remove = useMutation({
    mutationFn: (cid: string) => api.deleteConfiguration(projectId, cid),
    onSuccess: onChange,
  });
  return (
    <div className="card">
      <div className="eyebrow">100% product configurations</div>
      <h2 className="serif" style={{ marginTop: 8, fontSize: 24 }}>
        Named SKUs
      </h2>
      <p className="small muted">
        {concept("configuration", "named_configuration")!.pitfall} {concept("configuration", "effectivity")!.pitfall}
      </p>
      {configs.map((c) => (
        <div key={c.id} className="tree-item" style={{ cursor: "default" }}>
          <div className="id">{c.key}</div>
          <strong>{c.name}</strong>
          <p className="small muted">{c.description}</p>
          <div className="form-grid" style={{ marginTop: 8 }}>
            {variants.map((v) => (
              <Field key={v.id} label={v.name}>
                <select
                  value={c.selection[v.key] || ""}
                  onChange={(e) =>
                    patch.mutate({ cid: c.id, selection: { ...c.selection, [v.key]: e.target.value } })
                  }
                >
                  {!c.selection[v.key] && <option value="">— not set —</option>}
                  {v.values.map((val) => (
                    <option key={val.id} value={val.key}>
                      {val.name}
                    </option>
                  ))}
                </select>
              </Field>
            ))}
          </div>
          <div style={{ marginTop: 8 }}>
            <Btn kind="ghost" onClick={() => remove.mutate(c.id)}>
              Remove SKU
            </Btn>
          </div>
        </div>
      ))}
      <form
        className="form-grid"
        style={{ marginTop: 16 }}
        onSubmit={(e) => {
          e.preventDefault();
          add.mutate();
        }}
      >
        <Field label="SKU key">
          <input className="mono" required value={form.key} onChange={(e) => setForm({ ...form, key: e.target.value })} placeholder="pro-lidar-eu" />
        </Field>
        <Field label="Name">
          <input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Pro LiDAR EU" />
        </Field>
        {variants.map((v) => (
          <Field key={v.id} label={v.name}>
            <select
              value={form.selection[v.key] || ""}
              onChange={(e) => setForm({ ...form, selection: { ...form.selection, [v.key]: e.target.value } })}
            >
              {v.values.map((val) => (
                <option key={val.id} value={val.key}>
                  {val.name}
                </option>
              ))}
            </select>
          </Field>
        ))}
        <Btn type="submit" disabled={add.isPending}>
          Add configuration
        </Btn>
      </form>
      <MutationErrors of={[add, patch, remove]} />
    </div>
  );
}

function EffectivityTable({
  projectId,
  variants,
  artifacts,
  bom,
  onChange,
}: {
  projectId: string;
  variants: Variant[];
  artifacts: Artifact[];
  bom: BomItem[];
  onChange: () => void;
}) {
  const saveArt = useMutation({
    mutationFn: ({ aid, effectivity }: { aid: string; effectivity: Record<string, string[]> }) =>
      api.updateArtifact(projectId, aid, { effectivity }),
    onSuccess: onChange,
  });
  const saveBom = useMutation({
    mutationFn: ({ bid, effectivity }: { bid: string; effectivity: Record<string, string[]> }) =>
      api.updateBom(projectId, bid, { effectivity }),
    onSuccess: onChange,
  });
  const interesting = artifacts.filter(
    (a) =>
      ["requirement", "customer_feature", "hw_component", "test_case", "test_spec"].includes(a.kind) ||
      (a.effectivity && Object.keys(a.effectivity).length),
  );
  return (
    <div className="card" style={{ overflow: "auto" }}>
      <div className="eyebrow">Effectivity on the thread</div>
      <p className="small muted">Empty means common — the object stays in every 100% resolve.</p>
      <MutationErrors of={[saveArt, saveBom]} />
      <table>
        <thead>
          <tr>
            <th>Object</th>
            {variants.map((v) => (
              <th key={v.id}>{v.name}</th>
            ))}
            <th>Resolved</th>
          </tr>
        </thead>
        <tbody>
          {interesting.slice(0, 40).map((a) => (
            <tr key={a.id}>
              <td>
                <div className="mono">{a.identifier}</div>
                <div className="small">{a.title}</div>
              </td>
              {variants.map((v) => (
                <td key={v.id}>
                  <EffectivityChecks
                    variant={v}
                    selected={a.effectivity?.[v.key] || []}
                    onChange={(keys) => {
                      const next = { ...(a.effectivity || {}) };
                      if (keys.length) next[v.key] = keys;
                      else delete next[v.key];
                      saveArt.mutate({ aid: a.id, effectivity: next });
                    }}
                  />
                </td>
              ))}
              <td className="small muted">{formatEffectivity(a.effectivity)}</td>
            </tr>
          ))}
          {bom.map((row) => (
            <tr key={row.id}>
              <td>
                <div className="mono">{row.part_number}</div>
                <div className="small">BOM · {row.name}</div>
              </td>
              {variants.map((v) => (
                <td key={v.id}>
                  <EffectivityChecks
                    variant={v}
                    selected={row.effectivity?.[v.key] || []}
                    onChange={(keys) => {
                      const next = { ...(row.effectivity || {}) };
                      if (keys.length) next[v.key] = keys;
                      else delete next[v.key];
                      saveBom.mutate({ bid: row.id, effectivity: next });
                    }}
                  />
                </td>
              ))}
              <td className="small muted">{formatEffectivity(row.effectivity)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function EffectivityChecks({
  variant,
  selected,
  onChange,
}: {
  variant: Variant;
  selected: string[];
  onChange: (keys: string[]) => void;
}) {
  return (
    <div className="eff-checks">
      {variant.values.map((val) => {
        const on = selected.includes(val.key);
        return (
          <label key={val.id} className="field-check">
            <input
              type="checkbox"
              checked={on}
              onChange={() => onChange(on ? selected.filter((k) => k !== val.key) : [...selected, val.key])}
            />
            {val.name}
          </label>
        );
      })}
    </div>
  );
}

function CompareView({ data }: { data: ConfigCompare }) {
  return (
    <div className="stack">
      <div className="split">
        <div className="card" style={{ display: "flex", gap: 16, alignItems: "center" }}>
          <QualityRing value={data.quality_left.score} />
          <div>
            <div className="eyebrow">{data.left.name}</div>
            <div className="small muted">
              Coverage {data.quality_left.coverage}% · {data.quality_left.open_gaps} gaps
            </div>
          </div>
        </div>
        <div className="card" style={{ display: "flex", gap: 16, alignItems: "center" }}>
          <QualityRing value={data.quality_right.score} />
          <div>
            <div className="eyebrow">{data.right.name}</div>
            <div className="small muted">
              Coverage {data.quality_right.coverage}% · {data.quality_right.open_gaps} gaps · delta {data.quality_delta.score > 0 ? "+" : ""}
              {data.quality_delta.score}
            </div>
          </div>
        </div>
      </div>
      <div className="three">
        <DiffCard title="Requirements" left={data.left.name} right={data.right.name} onlyLeft={data.requirements.only_left} onlyRight={data.requirements.only_right} shared={data.requirements.shared} label={(r) => `${r.identifier} ${r.title}`} />
        <DiffCard title="Tests" left={data.left.name} right={data.right.name} onlyLeft={data.tests.only_left} onlyRight={data.tests.only_right} shared={data.tests.shared} label={(r) => `${r.identifier} ${r.title}`} />
        <DiffCard title="BOM" left={data.left.name} right={data.right.name} onlyLeft={data.bom.only_left} onlyRight={data.bom.only_right} shared={data.bom.shared} label={(r) => `${r.part_number} ${r.name}`} />
      </div>
    </div>
  );
}

function DiffCard<T>({
  title,
  left,
  right,
  onlyLeft,
  onlyRight,
  shared,
  label,
}: {
  title: string;
  left: string;
  right: string;
  onlyLeft: T[];
  onlyRight: T[];
  shared: number;
  label: (row: T) => string;
}) {
  return (
    <div className="card">
      <div className="eyebrow">{title}</div>
      <p className="small muted">{shared} shared</p>
      <div className="small">
        <strong>Only in {left}</strong>
        {onlyLeft.map((r, i) => (
          <div key={i}>{label(r)}</div>
        ))}
        {!onlyLeft.length && <div className="muted">—</div>}
        <strong style={{ display: "block", marginTop: 10 }}>Only in {right}</strong>
        {onlyRight.map((r, i) => (
          <div key={i}>{label(r)}</div>
        ))}
        {!onlyRight.length && <div className="muted">—</div>}
      </div>
    </div>
  );
}
