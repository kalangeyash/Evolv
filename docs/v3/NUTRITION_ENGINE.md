# EVOLV V3: Nutrition engine

The code is in `src/lib/nutrition/`. The screen is **Foods** (`/foods/`), which has six tabs:

- Log a meal
- Quick log
- Find food
- What can I eat?
- Recipes
- Add a food

The algorithm details are in [ALGORITHMS.md](ALGORITHMS.md) §3 and §10–13.

```mermaid
flowchart LR
  T["Typed meal<br/>'2 chapati, 1 katori dal'"] --> P[parse-meal.ts<br/>split · quantity · unit · modifiers]
  P --> S[search.ts<br/>fuzzy + aliases]
  S --> C[(Catalog<br/>USDA · labels · recipes · your foods · history)]
  P --> U[units.ts<br/>grams: exact / portion / density / estimate]
  U --> R[Review screen<br/>confirm estimates, fill missing quantities]
  R -->|addFoodEntry + approximateFields| J[(food_entries)]
  C --> O[optimizer.ts<br/>bounded search + LP bound]
  O --> W["What can I eat?"]
  C --> Rc[recipe.ts<br/>immutable versions]
```

## Food data and licensing

| Source | Contents | Licence | Where it is stored |
|---|---|---|---|
| USDA FoodData Central, SR Legacy (2018-04) | 98 foods chosen for Indian home cooking (grains and flours, dals and pulses, dairy including buffalo milk and curd, ghee, oils, eggs, meat, fruit, vegetables, nuts, tea, coffee, sugar) and 276 household portions, with gram weights | Public domain (CC0 1.0) | Generated into the bundle by `scripts/build-food-reference.mjs`. It is an 87 KB chunk loaded only on `/foods/`. |
| Labels the user enters | Per-100 g values from a package | The user's own data | `food_library` (`food_source = 'label'`) |
| The user's recipes | Computed from ingredients | The user's own data | `recipes`, `recipe_versions` |
| The user's history | Foods already logged, with the numbers they were logged with | The user's own data | Derived from `food_entries` |

Every USDA number is copied from the CSV files by the script. None was typed by hand. EVOLV writes only the display name, the category and the search aliases (English, Hindi and Marathi in Latin script, for example *dahi*, *matki*, *toor*, *chawli*, *bhindi*).

**Foods not in the dataset are not invented.** Paneer, chapati, bhakri, idli, dosa, poha, upma, misal, thali and ladoo are not in SR Legacy. The user can add them in three ways:

1. **Add a food** from the package label.
2. **Recipes**, which compute them from USDA ingredients. For example, chapati = whole-wheat flour + water + oil, with a measured cooked weight.
3. Their own **history**. Once logged, a food appears in search with the numbers it was logged with.

### Datasets evaluated and not imported

- **Open Food Facts:** ODbL. Redistributing it requires share-alike for the database and attribution. It also needs network access or a very large download, and its coverage of Indian packaged foods varies. It was not bundled. Barcode lookup against it is a possible optional, opt-in future feature.
- **IFCT 2017 (NIN, India):** the book is copyrighted and has no licence that allows redistribution, so it was not used.
- **INDB (Indian Nutrient Databank):** it has an academic licence; redistribution terms would need checking before it is used. Not imported.

## Nutrients

Calories, protein, carbohydrates, fat, fiber, sugar, added sugar, saturated fat, sodium, potassium, calcium, iron, magnesium, zinc, vitamin A, B12, C and D (`EXTENDED_NUTRIENTS`).

- Each value is a `number | null`, and **null means unknown**.
- Sums propagate unknown values instead of treating them as zero.
- The UI shows micronutrients only where the data has them, along with coverage ("Iron known for 4 of 6 items").
- Journal totals and adherence keep the V2 rules for missing, partial, complete, estimated and reported values (BUG-003 and BUG-004 fixes).

## Units and portions (`units.ts`)

| Kind | Units | How grams are found |
|---|---|---|
| Mass | g, kg, mg, oz, lb | Exact |
| Volume | ml, l, cup (236.6 ml), tbsp (14.8), tsp (4.93) | Multiplied by the food's density. Without a density, the result is an **estimate** the user must confirm. |
| Household | katori, bowl, glass, piece, slice, serving | Only a portion the food defines: USDA, label, user or recipe. Otherwise an **estimate** (`HOUSEHOLD_ESTIMATES_ML`), labelled with its source. |

Every portion shows its source: `portionSourceLabel` returns USDA, label, yours, recipe or estimate. An entry saved with an estimated quantity records `approximateFields`, so later analysis knows the value is an estimate.

## Recipes (`recipe.ts`)

- Each ingredient records its quantity. Oil, ghee and sugar are ordinary ingredients, so the amounts actually used are counted.
- Cooking method, raw weight, cooked weight, servings and notes are stored per version.
- The UI shows nutrition per serving and per 100 g. Per-100 g values use the cooked weight; if it was not measured, the raw weight is used and the label says so.
- **Versioning:**
  - An edit creates version n+1. Every version snapshots its ingredients' numbers, and the database enforces immutability (`recipe_version_immutable`).
  - Meals already logged store their own numbers, so changing a recipe never changes history.
  - `times_prepared` tracks frequently made recipes.
- **Frying oil:** only the absorbed oil should be entered. The guidance in the UI suggests weighing the oil before and after cooking.

## Smart logging

| Feature | Where | Notes |
|---|---|---|
| Recent meals | Quick log | Distinct meals from the last 60 days, logged again with one tap at the same quantities |
| Repeat yesterday | Quick log | Copies every entry from yesterday to today, keeping the original numbers |
| Meal templates | Log a meal → Save as template; Quick log → Templates | `meal_templates`; logging a template copies its items |
| Fuzzy search, typos, aliases | Find food, parser | `search.ts` |
| Natural-language parser and review | Log a meal | `parse-meal.ts`; nothing is saved without review |
| Custom foods | Add a food | Per-100 g values from a label, plus optional portions |
| Favorites | **Not implemented** | Recent meals and templates cover the same need; see FINAL_AUDIT |
| Barcode scanning, label OCR | **Deferred** | See FINAL_AUDIT (P3-09) |

Gemini reports still work as before: the V2 import flow is unchanged. Every V3 logging path works without Gemini.

## "What can I eat?" (`optimizer.ts`)

**Inputs:**

- calories remaining (defaults to today's target minus intake)
- protein still needed
- optional carbohydrate and fat caps
- up to 1–3 items
- diet from the fitness profile: vegetarian, vegan, eggetarian or non-vegetarian
- allergies and exclusions (matched by name and alias)

**Output:** up to 5 combinations. Each shows:

- the quantity of each food and the portion source
- kcal, protein, carbohydrates and fat
- why it was ranked where it is

When no combination is feasible, the reason comes from the LP bound and includes the numbers. Foods with unknown diet flags are excluded under a restrictive diet, and the screen says so.

## Tests

- `src/lib/nutrition/nutrition.test.ts`: units, search, parser, recipe math and immutability, optimizer feasibility and infeasibility, diet filters.
- `src/lib/v3-support.test.ts`: the catalog built from the library, recipes and history.
- `e2e/v3.spec.ts`: type → review → save; a missing quantity blocks saving; quick log template → log → repeat a recent meal.
- Cloud: `v3-schema.cloud.test.ts` covers recipe-version immutability and RLS.
