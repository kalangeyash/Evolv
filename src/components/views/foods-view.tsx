"use client";
import * as React from "react";
import { Plus, Trash2 } from "lucide-react";
import { useFoodRange, useProfile } from "@/hooks/use-data";
import { useFoodLibrary, useMealTemplates, usePersonalData, useRecipes, useRecipeVersions } from "@/hooks/use-v3";
import { useAction } from "@/hooks/use-action";
import { addFoodEntry } from "@/lib/db/repos";
import { deleteMealTemplate, saveMealTemplate, saveRecipeVersion, saveUserFood } from "@/lib/db/repos-v3";
import { buildCatalog, candidates } from "@/lib/nutrition/catalog";
import { nutrientsFor, sumProfiles, isComplete } from "@/lib/nutrition/math";
import { parseMealText, type ParsedMealItem } from "@/lib/nutrition/parse-meal";
import { allowedByDiet, suggestMeals, type DietType } from "@/lib/nutrition/optimizer";
import { todaySummary } from "@/lib/coach/coach";
import { computeRecipe, ingredientFrom, validateRecipe, type CookingMethod, type RecipeIngredient } from "@/lib/nutrition/recipe";
import { searchFoods } from "@/lib/nutrition/search";
import { resolveGrams, portionSourceLabel } from "@/lib/nutrition/units";
import { EXTENDED_NUTRIENTS, NUTRIENT_INFO, emptyProfile, type ExtNutrientKey, type Food, type NutrientProfile } from "@/lib/nutrition/types";
import { MEAL_CATEGORIES, type FoodEntry, type MealCategory, type MealTemplate, type NutrientKey, type RecipeRecord } from "@/lib/db/types";
import { copyableFood, recentMeals } from "@/lib/nutrition/history";
import { MEAL_LABELS, fmt } from "@/lib/utils/format";
import { shiftDate, todayISO } from "@/lib/utils/dates";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Callout, EmptyState, SkeletonPage } from "@/components/ui/feedback";
import { Field, Input, Select, Textarea, parseInputNumber, numToInput } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

const NO_EXCLUSIONS: string[] = [];
const V2_KEYS: NutrientKey[] = ["calories", "protein", "carbs", "fat", "fiber"];
const SOURCE_LABEL: Record<Food["source"], string> = { usda: "USDA", label: "Label", recipe: "Recipe", user: "Yours", history: "From your log" };

function useCatalog() {
  const today = todayISO();
  const library = useFoodLibrary();
  const recipes = useRecipes();
  const versions = useRecipeVersions();
  const entries = useFoodRange(shiftDate(today, -180), today);
  return React.useMemo(() => {
    if (!library || !recipes || !versions || !entries) return undefined;
    const foods = buildCatalog({ library, recipes, versions, entries });
    return { foods, entries, recipes, versions, candidates: candidates(foods, entries) };
  }, [library, recipes, versions, entries]);
}

export function FoodsView() {
  const cat = useCatalog();
  return (
    <div className="space-y-5">
      <PageHeader title="Foods" description="Type a meal in plain words, search the food database, get suggestions that fit what's left today, and build your own recipes. Everything runs on this device. No AI service is used." />
      {!cat ? <SkeletonPage /> : (
        <Tabs defaultValue="log">
          <TabsList><TabsTrigger value="log">Log a meal</TabsTrigger><TabsTrigger value="quick">Quick log</TabsTrigger><TabsTrigger value="search">Find food</TabsTrigger><TabsTrigger value="suggest">What can I eat?</TabsTrigger><TabsTrigger value="recipes">Recipes</TabsTrigger><TabsTrigger value="custom">Add a food</TabsTrigger></TabsList>
          <TabsContent value="log" className="mt-4"><MealLogger foods={cat.foods} /></TabsContent>
          <TabsContent value="quick" className="mt-4"><QuickLog entries={cat.entries} /></TabsContent>
          <TabsContent value="search" className="mt-4"><FoodSearch foods={cat.foods} /></TabsContent>
          <TabsContent value="suggest" className="mt-4"><Suggest cands={cat.candidates} /></TabsContent>
          <TabsContent value="recipes" className="mt-4"><Recipes foods={cat.foods} recipes={cat.recipes} /></TabsContent>
          <TabsContent value="custom" className="mt-4"><CustomFood /></TabsContent>
        </Tabs>
      )}
    </div>
  );
}

/* ------------------------------------------------------------ meal log */

interface ReviewItem { item: ParsedMealItem; food: Food | null; grams: number | null; estimate: boolean }

function MealLogger({ foods }: { foods: Food[] }) {
  const { run, busy } = useAction();
  const [text, setText] = React.useState("");
  const [items, setItems] = React.useState<ReviewItem[] | null>(null);
  const [meal, setMeal] = React.useState<MealCategory>("lunch");
  const [confirmed, setConfirmed] = React.useState(false);
  const [date, setDate] = React.useState(todayISO());
  const [tplName, setTplName] = React.useState("");

  const parse = () => {
    const p = parseMealText(text, foods);
    setItems(p.items.map((item) => ({ item, food: item.chosen, grams: item.grams?.grams ?? null, estimate: !!item.grams?.needsConfirmation || item.quantity.implied })));
    setConfirmed(false);
  };
  const patch = (i: number, p: Partial<ReviewItem>) => setItems((xs) => xs!.map((x, j) => (j === i ? { ...x, ...p } : x)));
  const ready = items?.filter((x) => x.food && x.grams && x.grams > 0) ?? [];
  const missing = (items?.length ?? 0) - ready.length;
  const estimates = ready.some((x) => x.estimate);
  const sum = sumProfiles(ready.map((x) => nutrientsFor(x.food!, x.grams!)));

  const save = async () => {
    const values = Object.fromEntries(V2_KEYS.map((k) => [k, isComplete(sum, k) && sum.totals[k] !== null ? Math.round(sum.totals[k]! * 10) / 10 : null])) as Record<NutrientKey, number | null>;
    const partial = V2_KEYS.filter((k) => !isComplete(sum, k) && sum.coverage[k].known > 0);
    const r = await run(() => addFoodEntry({
      date, time: null, mealCategory: meal, mealLabel: MEAL_LABELS[meal], mealName: ready.map((x) => x.food!.name).join(", ").slice(0, 500),
      description: ready.map((x) => `${Math.round(x.grams!)} g ${x.food!.name}${x.estimate ? " (estimated portion)" : ""}`).join("; "),
      quantity: null, brand: null, foodScore: null, foodScoreScale: null,
      notes: partial.length ? `Left blank because not every item has a value: ${partial.join(", ")}.` : null,
      ...values,
    }, { approximateFields: estimates ? V2_KEYS.filter((k) => values[k] !== null) : [] }), "Meal added to your journal.");
    if (r.ok) { setItems(null); setText(""); }
  };

  return (
    <div className="space-y-4">
      <Card><CardBody className="space-y-3">
        <Field label="What did you eat?" htmlFor="meal-text" hint="For example: 2 chapati, 150g paneer bhurji, 1 katori dal, tea with little sugar. English, Hindi and Marathi food names work.">
          <Textarea id="meal-text" rows={3} value={text} onChange={(e) => setText(e.target.value)} />
        </Field>
        <Button variant="primary" disabled={!text.trim()} onClick={parse}>Read meal</Button>
      </CardBody></Card>
      {items ? (
        <Card>
          <CardHeader title="Check before saving" description="Nothing is saved until you confirm. Unknown values are left blank, never set to zero." />
          <CardBody className="space-y-3">
            {items.map((x, i) => (
              <div key={i} className="space-y-1.5 rounded-[10px] border border-line/70 p-2.5">
                <p className="text-[12px] text-muted">“{x.item.text}”{x.item.preparation.length ? ` · ${x.item.preparation.join(", ")}` : ""}</p>
                <div className="grid gap-2 sm:grid-cols-[1fr_8rem_2.5rem]">
                  <Select aria-label={`Food for ${x.item.text}`} value={x.food?.id ?? ""} onChange={(e) => {
                    const f = x.item.matches.find((m) => m.food.id === e.target.value)?.food ?? null;
                    const g = f && x.item.quantity.amount ? resolveGrams(f, x.item.quantity.amount, x.item.quantity.unit) : null;
                    patch(i, { food: f, grams: g?.grams ?? x.grams, estimate: !!g?.needsConfirmation });
                  }}>
                    <option value="">{x.item.matches.length ? "Choose the food…" : "No match. Add it under “Add a food”"}</option>
                    {x.item.matches.map((m) => <option key={m.food.id} value={m.food.id}>{m.food.name} · {SOURCE_LABEL[m.food.source]}</option>)}
                  </Select>
                  <Input aria-label={`Grams of ${x.item.text}`} inputMode="decimal" placeholder="grams" value={numToInput(x.grams)} onChange={(e) => patch(i, { grams: parseInputNumber(e.target.value), estimate: false })} />
                  <Button size="icon" variant="ghost" aria-label={`Remove ${x.item.text}`} onClick={() => setItems((xs) => xs!.filter((_, j) => j !== i))}><Trash2 /></Button>
                </div>
                {x.item.grams?.explanation ? <p className="text-[12px] text-muted">{x.item.grams.explanation}</p> : null}
                {x.item.issues.map((is) => <p key={is.message} className={`text-[12px] ${is.kind === "estimate" ? "text-warn" : "text-muted"}`}>{is.message}</p>)}
                {x.food && x.grams ? <p className="text-[12.5px]">{fmt(nutrientsFor(x.food, x.grams).calories, { decimals: 0 })} kcal · {fmt(nutrientsFor(x.food, x.grams).protein, { decimals: 1 })} g protein{x.estimate ? <Badge tone="warn" className="ml-2">estimated portion</Badge> : null}</p> : null}
              </div>
            ))}
            <div className="flex flex-wrap items-end gap-3">
              <Field label="Meal" htmlFor="mealcat"><Select id="mealcat" value={meal} onChange={(e) => setMeal(e.target.value as MealCategory)}>{MEAL_CATEGORIES.map((c) => <option key={c} value={c}>{MEAL_LABELS[c]}</option>)}</Select></Field>
              <Field label="Date" htmlFor="mealdate"><Input id="mealdate" type="date" max={todayISO()} value={date} onChange={(e) => setDate(e.target.value)} /></Field>
            </div>
            <p className="text-[13.5px] font-medium">Total: {fmt(sum.totals.calories, { decimals: 0 })} kcal · {fmt(sum.totals.protein, { decimals: 1 })} g protein · {fmt(sum.totals.carbs, { decimals: 1 })} g carbs · {fmt(sum.totals.fat, { decimals: 1 })} g fat</p>
            {missing ? <Callout tone="warn">{missing} item{missing === 1 ? " still needs" : "s still need"} a food and an amount.</Callout> : null}
            {estimates ? <label className="flex items-center gap-2 text-[13px]"><input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />I&apos;ve checked the estimated portions. Save them marked as approximate.</label> : null}
            <div className="flex flex-wrap gap-2">
              <Button variant="primary" disabled={busy || !ready.length || missing > 0 || (estimates && !confirmed)} onClick={save}>Save to journal</Button>
              <Input aria-label="Template name" className="w-48" placeholder="Template name" value={tplName} onChange={(e) => setTplName(e.target.value)} />
              <Button variant="outline" disabled={busy || !ready.length || missing > 0 || !tplName.trim()} onClick={async () => {
                const r = await run(() => saveMealTemplate({ name: tplName, mealCategory: meal, items: ready.map((x) => ({ name: x.food!.name, foodId: x.food!.id, grams: Math.round(x.grams!), nutrients: nutrientsFor(x.food!, x.grams!) })) }), "Saved as a template (see Quick log).");
                if (r.ok) setTplName("");
              }}>Save as template</Button>
            </div>
          </CardBody>
        </Card>
      ) : null}
    </div>
  );
}

/* -------------------------------------------------------------- search */

function FoodSearch({ foods }: { foods: Food[] }) {
  const [q, setQ] = React.useState("");
  const [sel, setSel] = React.useState<Food | null>(null);
  const hits = React.useMemo(() => (q.trim() ? searchFoods(foods, q, { limit: 20 }) : []), [foods, q]);
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,20rem)_1fr]">
      <Card><CardBody className="space-y-2">
        <Input aria-label="Search foods" placeholder="chapati, dahi, matki, paneer…" value={q} onChange={(e) => setQ(e.target.value)} />
        <ul className="space-y-0.5">{hits.map((h) => (
          <li key={h.food.id}><button className={`w-full rounded-[8px] px-2 py-1.5 text-left text-[13px] hover:bg-surface-2 ${sel?.id === h.food.id ? "bg-surface-2" : ""}`} onClick={() => setSel(h.food)}>
            {h.food.name}<span className="block text-[11.5px] text-muted">{SOURCE_LABEL[h.food.source]} · {fmt(h.food.per100g.calories, { decimals: 0 })} kcal/100 g{h.kind !== "exact" && h.matched !== h.food.name ? ` · matched “${h.matched}”` : ""}</span>
          </button></li>
        ))}</ul>
        {q.trim() && !hits.length ? <p className="text-[13px] text-muted">No match. You can add it under “Add a food”.</p> : null}
      </CardBody></Card>
      {sel ? <FoodDetail food={sel} /> : <p className="text-[13px] text-muted">Search, then pick a food to see its nutrients and portions.</p>}
    </div>
  );
}

function FoodDetail({ food }: { food: Food }) {
  const known = EXTENDED_NUTRIENTS.filter((k) => food.per100g[k] !== null);
  return (
    <Card><CardHeader title={food.name} description={`${SOURCE_LABEL[food.source]}${food.sourceRef ? ` · ${food.sourceRef}` : ""}`} />
      <CardBody className="space-y-3 text-[13px]">
        <table className="w-full"><caption className="text-left text-[12px] text-muted">Per 100 g · {known.length} of {EXTENDED_NUTRIENTS.length} nutrients available</caption>
          <tbody>{EXTENDED_NUTRIENTS.map((k) => <tr key={k} className="border-t border-line/50"><th className="py-1 text-left font-normal">{NUTRIENT_INFO[k].label}</th><td className="py-1 text-right tabular-nums">{food.per100g[k] === null ? <span className="text-muted">unknown</span> : `${fmt(food.per100g[k], { decimals: 1 })} ${NUTRIENT_INFO[k].unit}`}</td></tr>)}</tbody>
        </table>
        {food.portions.length ? <div><p className="font-medium">Portions</p><ul>{food.portions.map((p) => <li key={p.label}>{p.label} = {fmt(p.grams, { decimals: 0 })} g <span className="text-muted">({portionSourceLabel(p.source)}{p.uncertaintyPct ? `, ±${p.uncertaintyPct}%` : ""})</span></li>)}</ul></div> : null}
        {food.aliases.length ? <p className="text-muted">Also called: {food.aliases.join(", ")}</p> : null}
      </CardBody></Card>
  );
}

/* ------------------------------------------------------------- suggest */

function Suggest({ cands }: { cands: ReturnType<typeof candidates> }) {
  const data = usePersonalData(30);
  const profile = useProfile();
  const [kcal, setKcal] = React.useState<number | null>(null);
  const [protein, setProtein] = React.useState<number | null>(null);
  const [diet, setDiet] = React.useState<DietType | null>(null);
  const [items, setItems] = React.useState(3);
  const summary = React.useMemo(() => (data ? todaySummary({ ...data.assistant, plan: data.plan, recovery: data.recovery, insights: [] }) : null), [data]);
  const d = diet ?? ((profile?.fitness?.dietType as DietType | undefined) ?? "any");
  const exclusions = profile?.fitness?.exclusions ?? NO_EXCLUSIONS;
  const remainingKcal = summary?.calories.remaining ?? null;
  const p = summary?.macros.find((m) => m.key === "protein");
  const remainingProtein = p?.target != null ? Math.max(0, Math.round(p.target - (p.consumed ?? 0))) : null;
  const k = kcal ?? (remainingKcal !== null && remainingKcal > 0 ? remainingKcal : null);
  const pr = protein ?? remainingProtein;
  const res = React.useMemo(
    () => (k && pr !== null ? suggestMeals(cands.filter((c) => allowedByDiet(c.food, d, exclusions)), { caloriesMax: k, proteinMin: pr, maxItems: items }, { limit: 5 }) : null),
    [cands, k, pr, d, exclusions, items],
  );
  if (!data || profile === undefined) return <SkeletonPage />;
  return (
    <div className="space-y-4">
      <Card><CardBody className="grid gap-3 sm:grid-cols-4">
        <Field label="Calories available" htmlFor="sk" hint={remainingKcal !== null ? `Today: ${fmt(remainingKcal)} left` : "No calorie target set"}><Input id="sk" inputMode="numeric" value={numToInput(k)} onChange={(e) => setKcal(parseInputNumber(e.target.value))} /></Field>
        <Field label="Protein wanted (g)" htmlFor="sp" hint={remainingProtein !== null ? `Today: ${fmt(remainingProtein)} g to target` : undefined}><Input id="sp" inputMode="numeric" value={numToInput(pr)} onChange={(e) => setProtein(parseInputNumber(e.target.value))} /></Field>
        <Field label="Diet" htmlFor="sd"><Select id="sd" value={d} onChange={(e) => setDiet(e.target.value as DietType)}><option value="any">Any</option><option value="vegetarian">Vegetarian</option><option value="eggetarian">Eggetarian</option><option value="vegan">Vegan</option><option value="non-vegetarian">Non-vegetarian</option></Select></Field>
        <Field label="Up to items" htmlFor="si"><Select id="si" value={items} onChange={(e) => setItems(Number(e.target.value))}>{[1, 2, 3, 4].map((n) => <option key={n} value={n}>{n}</option>)}</Select></Field>
      </CardBody></Card>
      {!res ? <EmptyState title="Set a calorie budget and a protein amount" body="Fill in the two numbers above, or set targets on the Goals page to have them filled in for you." /> : (
        <>
          <Callout tone={res.feasible ? "info" : "warn"}>{res.explanation}</Callout>
          {res.suggestions.map((s, i) => (
            <Card key={i}><CardBody className="space-y-1.5">
              <ul className="text-[13.5px]">{s.items.map((it) => <li key={it.food.id}><span className="font-medium">{it.portion.label}</span> {it.food.name} <span className="text-muted">· {fmt(it.calories, { decimals: 0 })} kcal, {fmt(it.protein, { decimals: 1 })} g protein</span></li>)}</ul>
              <p className="text-[13px]">{fmt(s.calories, { decimals: 0 })} kcal · {fmt(s.protein, { decimals: 1 })} g protein{s.carbs !== null ? ` · ${fmt(s.carbs, { decimals: 1 })} g carbs` : ""}{s.fat !== null ? ` · ${fmt(s.fat, { decimals: 1 })} g fat` : ""}</p>
              <p className="text-[12px] text-muted">{s.rationale}</p>
            </CardBody></Card>
          ))}
        </>
      )}
    </div>
  );
}

/* ------------------------------------------------------------- recipes */

const METHODS: CookingMethod[] = ["none", "boiled", "steamed", "pressure-cooked", "roasted", "baked", "shallow-fried", "deep-fried", "sauteed", "other"];

function Recipes({ foods, recipes }: { foods: Food[]; recipes: RecipeRecord[] }) {
  const versions = useRecipeVersions();
  const { run, busy } = useAction();
  const [editing, setEditing] = React.useState<RecipeRecord | null>(null);
  const [name, setName] = React.useState("");
  const [servings, setServings] = React.useState<number | null>(1);
  const [cooked, setCooked] = React.useState<number | null>(null);
  const [method, setMethod] = React.useState<CookingMethod>("none");
  const [ings, setIngs] = React.useState<RecipeIngredient[]>([]);
  const [q, setQ] = React.useState("");
  const hits = q.trim() ? searchFoods(foods.filter((f) => f.source !== "recipe"), q, { limit: 6 }) : [];

  const load = (r: RecipeRecord) => {
    const v = versions?.find((x) => x.recipeId === r.id && x.version === r.currentVersion)?.data;
    if (!v) return;
    setEditing(r); setName(r.name); setServings(v.servings); setCooked(v.cookedWeightG); setMethod(v.method); setIngs(v.ingredients);
  };
  const reset = () => { setEditing(null); setName(""); setServings(1); setCooked(null); setMethod("none"); setIngs([]); };
  const draft = { name, ingredients: ings, servings: servings ?? 0, cookedWeightG: cooked };
  const errs = validateRecipe(draft);
  const n = !errs.length ? computeRecipe(draft) : null;

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,16rem)_1fr]">
      <Card><CardBody className="space-y-1">
        <Button size="sm" variant="outline" onClick={reset}><Plus />New recipe</Button>
        {recipes.filter((r) => !r.archived).map((r) => <button key={r.id} className={`block w-full rounded-[8px] px-2 py-1.5 text-left text-[13px] hover:bg-surface-2 ${editing?.id === r.id ? "bg-surface-2" : ""}`} onClick={() => load(r)}>{r.name}<span className="block text-[11.5px] text-muted">version {r.currentVersion}</span></button>)}
      </CardBody></Card>
      <Card><CardHeader title={editing ? `Edit ${editing.name}` : "New recipe"} description={editing ? "Saving creates a new version. Meals already logged keep the numbers they were saved with." : "Weigh the ingredients raw. Add the cooked weight if you can, for accurate per-100 g values."} />
        <CardBody className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-4">
            <Field label="Name" htmlFor="rn"><Input id="rn" value={name} onChange={(e) => setName(e.target.value)} /></Field>
            <Field label="Servings" htmlFor="rs"><Input id="rs" inputMode="decimal" value={numToInput(servings)} onChange={(e) => setServings(parseInputNumber(e.target.value))} /></Field>
            <Field label="Cooked weight (g)" htmlFor="rc" hint="Optional"><Input id="rc" inputMode="decimal" value={numToInput(cooked)} onChange={(e) => setCooked(parseInputNumber(e.target.value))} /></Field>
            <Field label="Method" htmlFor="rm"><Select id="rm" value={method} onChange={(e) => setMethod(e.target.value as CookingMethod)}>{METHODS.map((m) => <option key={m} value={m}>{m}</option>)}</Select></Field>
          </div>
          <ul className="space-y-1.5">{ings.map((g, i) => (
            <li key={`${g.foodId}-${i}`} className="grid grid-cols-[1fr_6rem_2.5rem] items-center gap-2 text-[13px]">
              <span>{g.name}</span>
              <Input aria-label={`Grams of ${g.name}`} inputMode="decimal" value={numToInput(g.grams)} onChange={(e) => setIngs((xs) => xs.map((x, j) => (j === i ? { ...x, grams: parseInputNumber(e.target.value) ?? 0 } : x)))} />
              <Button size="icon" variant="ghost" aria-label={`Remove ${g.name}`} onClick={() => setIngs((xs) => xs.filter((_, j) => j !== i))}><Trash2 /></Button>
            </li>
          ))}</ul>
          <Input aria-label="Add ingredient" placeholder="Add ingredient: oil, ghee, rice, toor dal…" value={q} onChange={(e) => setQ(e.target.value)} />
          {hits.length ? <div className="flex flex-wrap gap-1.5">{hits.map((h) => <Button key={h.food.id} size="sm" variant="outline" onClick={() => { setIngs((xs) => [...xs, ingredientFrom(h.food, 100)]); setQ(""); }}>{h.food.name}</Button>)}</div> : null}
          {errs.length && ings.length ? <p className="text-[12.5px] text-warn">{errs.join(" ")}</p> : null}
          {n ? (
            <div className="rounded-[10px] bg-surface-2 p-2.5 text-[13px]">
              <p>Per serving ({fmt(n.servingGrams, { decimals: 0 })} g): {fmt(n.perServing.calories, { decimals: 0 })} kcal · {fmt(n.perServing.protein, { decimals: 1 })} g protein · {fmt(n.perServing.carbs, { decimals: 1 })} g carbs · {fmt(n.perServing.fat, { decimals: 1 })} g fat</p>
              <p>Per 100 g ({n.basis} weight): {fmt(n.per100g.calories, { decimals: 0 })} kcal · {fmt(n.per100g.protein, { decimals: 1 })} g protein</p>
              {n.warnings.map((w) => <p key={w} className="text-warn">{w}</p>)}
            </div>
          ) : null}
          <Button variant="primary" disabled={busy || !n} onClick={async () => {
            const r = await run(() => saveRecipeVersion(editing, name, { name, ingredients: ings, servings: servings ?? 0, cookedWeightG: cooked, method, instructions: null }), editing ? "Saved as a new version." : "Recipe saved.");
            if (r.ok) reset();
          }}>{editing ? `Save as version ${editing.currentVersion + 1}` : "Save recipe"}</Button>
        </CardBody></Card>
    </div>
  );
}

/* -------------------------------------------------------------- custom */

const CUSTOM_KEYS: ExtNutrientKey[] = ["calories", "protein", "carbs", "fat", "fiber", "sugar", "sodium"];

function CustomFood() {
  const { run, busy } = useAction();
  const [name, setName] = React.useState("");
  const [per, setPer] = React.useState<NutrientProfile>(emptyProfile());
  const [basis, setBasis] = React.useState<number | null>(100);
  const [portion, setPortion] = React.useState({ label: "", grams: null as number | null });
  const [fromLabel, setFromLabel] = React.useState(true);
  const scale = basis && basis > 0 ? 100 / basis : null;
  const save = async () => {
    const per100g = Object.fromEntries(EXTENDED_NUTRIENTS.map((k) => [k, per[k] === null || !scale ? null : Math.round(per[k]! * scale * 100) / 100])) as NutrientProfile;
    const portions = portion.label.trim() && portion.grams ? [{ label: portion.label.trim(), amount: 1, grams: portion.grams, source: "user" as const, uncertaintyPct: null, unit: "serving" }] : [];
    const f: Food = { id: "", name, brand: null, category: "my foods", aliases: [], per100g, portions, source: fromLabel ? "label" : "user", sourceRef: null, diet: null, densityGPerMl: null };
    const r = await run(() => saveUserFood(f), "Food added.");
    if (r.ok) { setName(""); setPer(emptyProfile()); setPortion({ label: "", grams: null }); }
  };
  return (
    <Card><CardHeader title="Add a food" description="Copy the values from the nutrition label. Leave a box empty if you don't know the value. Empty is never treated as zero." />
      <CardBody className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Name" htmlFor="cf-n"><Input id="cf-n" value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <Field label="Values are per (g)" htmlFor="cf-b" hint="100 for most labels"><Input id="cf-b" inputMode="decimal" value={numToInput(basis)} onChange={(e) => setBasis(parseInputNumber(e.target.value))} /></Field>
          <label className="flex items-end gap-2 pb-2 text-[13px]"><input type="checkbox" checked={fromLabel} onChange={(e) => setFromLabel(e.target.checked)} />From a nutrition label</label>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">{CUSTOM_KEYS.map((k) => (
          <Field key={k} label={`${NUTRIENT_INFO[k].label} (${NUTRIENT_INFO[k].unit})`} htmlFor={`cf-${k}`}><Input id={`cf-${k}`} inputMode="decimal" value={numToInput(per[k])} onChange={(e) => setPer((p) => ({ ...p, [k]: parseInputNumber(e.target.value) }))} /></Field>
        ))}</div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Your usual portion" htmlFor="cf-pl" hint="Optional, e.g. 1 bowl"><Input id="cf-pl" value={portion.label} onChange={(e) => setPortion((p) => ({ ...p, label: e.target.value }))} /></Field>
          <Field label="Portion weight (g)" htmlFor="cf-pg"><Input id="cf-pg" inputMode="decimal" value={numToInput(portion.grams)} onChange={(e) => setPortion((p) => ({ ...p, grams: parseInputNumber(e.target.value) }))} /></Field>
        </div>
        <Button variant="primary" disabled={busy || !name.trim() || per.calories === null || !scale} onClick={save}>Save food</Button>
      </CardBody></Card>
  );
}

/* ----------------------------------------------------------- quick log */

const approx = (e: FoodEntry) => e.approximateFields.filter((f): f is NutrientKey => (V2_KEYS as string[]).includes(f));

function templateValues(t: MealTemplate): { values: Record<NutrientKey, number | null>; partial: NutrientKey[] } {
  const sum = sumProfiles(t.items.map((i) => i.nutrients));
  const values = Object.fromEntries(V2_KEYS.map((k) => [k, isComplete(sum, k) && sum.totals[k] !== null ? Math.round(sum.totals[k]! * 10) / 10 : null])) as Record<NutrientKey, number | null>;
  return { values, partial: V2_KEYS.filter((k) => !isComplete(sum, k) && sum.coverage[k].known > 0) };
}

function QuickLog({ entries }: { entries: FoodEntry[] }) {
  const templates = useMealTemplates();
  const { run, busy } = useAction();
  const today = todayISO();
  const yesterday = shiftDate(today, -1);
  const yEntries = entries.filter((e) => e.date === yesterday).sort((a, b) => a.order - b.order);
  const recent = recentMeals(entries.filter((e) => e.date < today && e.date >= shiftDate(today, -60)), 12);
  if (!templates) return <SkeletonPage />;
  const logAgain = (e: FoodEntry) => run(() => addFoodEntry({ ...copyableFood(e), date: today }, { approximateFields: approx(e) }), `${e.mealName} added to today.`);
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card><CardHeader title="Repeat yesterday" description={yEntries.length ? `${yEntries.length} entr${yEntries.length === 1 ? "y" : "ies"}, ${fmt(yEntries.reduce((a, e) => a + (e.calories ?? 0), 0))} kcal known` : "Nothing logged yesterday."} />
        <CardBody className="space-y-2 text-[13px]">
          {yEntries.length ? <ul className="text-muted">{yEntries.map((e) => <li key={e.id}>{e.mealName}</li>)}</ul> : null}
          <Button variant="primary" disabled={busy || !yEntries.length} onClick={() => run(async () => { for (const e of yEntries) await addFoodEntry({ ...copyableFood(e), date: today }, { approximateFields: approx(e) }); }, "Yesterday's meals copied to today.")}>Copy all to today</Button>
        </CardBody></Card>
      <Card><CardHeader title="Templates" description="Saved from “Log a meal”. Logging one adds a single journal entry with the summed values." />
        <CardBody className="space-y-2 text-[13px]">
          {templates.length ? templates.map((t) => {
            const { values, partial } = templateValues(t);
            return (
              <div key={t.id} className="flex flex-wrap items-center gap-2 border-b border-line/50 pb-2">
                <div className="min-w-0 flex-1"><p className="font-medium">{t.name}</p><p className="text-muted">{t.items.length} items · {values.calories === null ? "calories incomplete" : `${fmt(values.calories)} kcal`}{values.protein !== null ? ` · ${fmt(values.protein, { decimals: 1 })} g protein` : ""}</p></div>
                <Button size="sm" variant="primary" disabled={busy} onClick={() => run(() => addFoodEntry({
                  date: today, time: null, mealCategory: t.mealCategory ?? "other", mealLabel: MEAL_LABELS[t.mealCategory ?? "other"], mealName: t.name, description: t.items.map((i) => `${i.grams ?? "?"} g ${i.name}`).join("; "),
                  quantity: null, brand: null, foodScore: null, foodScoreScale: null, notes: partial.length ? `Left blank because not every item has a value: ${partial.join(", ")}.` : null, ...values,
                }), `${t.name} added to today.`)}>Log today</Button>
                <Button size="icon" variant="ghost" aria-label={`Delete template ${t.name}`} onClick={() => { if (confirm(`Delete template “${t.name}”?`)) void run(() => deleteMealTemplate(t.id), "Template deleted."); }}><Trash2 /></Button>
              </div>
            );
          }) : <p className="text-muted">No templates yet.</p>}
        </CardBody></Card>
      <Card className="lg:col-span-2"><CardHeader title="Recent meals" description="Distinct meals from the last 60 days, newest first. Logging copies the values as they were saved." />
        <CardBody>
          {recent.length ? <ul className="divide-y divide-line/50 text-[13px]">{recent.map((e) => (
            <li key={e.id} className="flex flex-wrap items-center gap-2 py-1.5">
              <div className="min-w-0 flex-1"><p className="font-medium">{e.mealName}</p><p className="text-muted">{e.date} · {e.calories === null ? "calories unknown" : `${fmt(e.calories)} kcal`}{e.protein !== null ? ` · ${fmt(e.protein, { decimals: 1 })} g protein` : ""}</p></div>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => logAgain(e)}>Log today</Button>
            </li>
          ))}</ul> : <p className="text-[13px] text-muted">Meals you log will appear here.</p>}
        </CardBody></Card>
    </div>
  );
}
