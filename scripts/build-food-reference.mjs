#!/usr/bin/env node
/**
 * Builds EVOLV's reference food table from USDA FoodData Central, SR Legacy
 * (April 2018 release), which the USDA publishes in the public domain
 * (CC0 1.0): https://fdc.nal.usda.gov/download-datasets
 *
 *   curl -L -o sr.zip https://fdc.nal.usda.gov/fdc-datasets/FoodData_Central_sr_legacy_food_csv_2018-04.zip
 *   unzip sr.zip -d sr
 *   node scripts/build-food-reference.mjs sr/FoodData_Central_sr_legacy_food_csv_2018-04
 *
 * Writes src/lib/nutrition/reference-foods.generated.ts. Every number in that
 * file is copied from the CSVs, never typed by hand: nutrients per 100 g
 * (food_nutrient.csv) and household portions with their gram weights
 * (food_portion.csv). Only the EVOLV display name, category and search aliases
 * (English, Hindi and Marathi names in Latin script) are written here.
 *
 * Foods the dataset does not contain (paneer, chapati, idli, poha…) are NOT
 * invented: users add them from a label, build them as a recipe from these
 * ingredients, or save them from their own history. See docs/v3/NUTRITION_ENGINE.md.
 */
import { createReadStream, readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dir = process.argv[2];
if (!dir) {
  console.error("Usage: node scripts/build-food-reference.mjs <path to the SR Legacy CSV folder>");
  process.exit(1);
}

/** [fdcId, EVOLV name, category, aliases] */
const FOODS = [
  // Grains and flours
  [168878, "Rice, white, cooked", "grains", ["rice", "chawal", "bhaat", "bhat", "steamed rice", "plain rice", "cooked rice"]],
  [168877, "Rice, white, raw", "grains", ["raw rice", "uncooked rice", "tandul"]],
  [169704, "Rice, brown, cooked", "grains", ["brown rice"]],
  [169714, "Rice flour, white", "grains", ["rice flour", "chawal ka atta", "tandul pith", "tandlache peeth"]],
  [168893, "Wheat flour, whole-grain", "grains", ["atta", "gehu atta", "gehun ka atta", "kanik", "whole wheat flour", "chapati flour"]],
  [174076, "Paratha, whole wheat (commercial, frozen)", "grains", ["paratha", "parotha", "frozen paratha"]],
  [172688, "Bread, whole-wheat", "grains", ["brown bread", "whole wheat bread", "wheat bread"]],
  [168943, "Sorghum flour, whole-grain", "grains", ["jowar", "jowar atta", "jwari", "jwarichi pith", "sorghum"]],
  [172023, "Millet flour (proso)", "grains", ["millet flour"]],
  [168871, "Millet, cooked", "grains", ["millet", "cooked millet"]],
  [169715, "Semolina, enriched", "grains", ["rava", "rawa", "sooji", "suji", "semolina"]],
  [173904, "Oats, dry", "grains", ["oats", "oatmeal", "rolled oats"]],
  [168917, "Quinoa, cooked", "grains", ["quinoa"]],
  [170285, "Barley, pearled, cooked", "grains", ["barley", "jau"]],
  // Pulses and legumes
  [172437, "Pigeon peas (toor), cooked", "pulses", ["toor dal", "tur dal", "tuvar dal", "arhar dal", "toor", "tur", "pigeon peas", "dal", "varan"]],
  [172436, "Pigeon peas (toor), raw", "pulses", ["raw toor dal", "raw tur dal", "toor dal raw"]],
  [172421, "Lentils, cooked", "pulses", ["masoor", "masoor dal", "lentils", "lentil dal"]],
  [172420, "Lentils, raw", "pulses", ["raw masoor", "masoor dal raw"]],
  [173757, "Chickpeas, cooked", "pulses", ["chana", "kabuli chana", "chole", "chhole", "harbhara", "garbanzo"]],
  [173756, "Chickpeas, raw", "pulses", ["raw chana", "dry chana"]],
  [174288, "Chickpea flour (besan)", "pulses", ["besan", "gram flour", "chana pith", "besan pith"]],
  [174257, "Mung beans, cooked", "pulses", ["moong", "mung", "moong dal", "hirva moog", "green gram", "moog"]],
  [174256, "Mung beans, raw", "pulses", ["raw moong", "moong dal raw", "dry moong"]],
  [169137, "Mung bean sprouts, boiled", "pulses", ["moong sprouts", "sprouted moong", "mod aalele moog", "sprouts"]],
  [172426, "Moth beans (matki), cooked", "pulses", ["matki", "moth", "moth beans", "matki usal"]],
  [172425, "Moth beans (matki), raw", "pulses", ["raw matki", "dry matki"]],
  [174259, "Black gram (urad), raw", "pulses", ["urad", "urad dal", "udid", "udid dal", "black gram"]],
  [175194, "Kidney beans (rajma), cooked", "pulses", ["rajma", "kidney beans"]],
  [173759, "Cowpeas (chawli), cooked", "pulses", ["chawli", "lobia", "black-eyed peas", "cowpeas"]],
  [172475, "Tofu, firm", "pulses", ["tofu"]],
  [174276, "Soy protein isolate", "pulses", ["soy protein", "soy protein isolate"]],
  // Dairy and eggs
  [171265, "Milk, whole (3.25% fat)", "dairy", ["milk", "doodh", "dudh", "full cream milk", "whole milk"]],
  [171267, "Milk, reduced fat (2%)", "dairy", ["2% milk", "reduced fat milk"]],
  [170872, "Milk, low fat (1%)", "dairy", ["1% milk", "low fat milk"]],
  [171280, "Milk, buffalo", "dairy", ["buffalo milk", "bhains ka doodh", "mhashiche dudh", "mhais dudh"]],
  [171284, "Yogurt (curd), plain, whole milk", "dairy", ["curd", "dahi", "dahee", "yogurt", "yoghurt"]],
  [170886, "Yogurt (curd), plain, low fat", "dairy", ["low fat curd", "low fat dahi", "low fat yogurt"]],
  [170874, "Buttermilk, cultured, low fat", "dairy", ["buttermilk", "cultured buttermilk"]],
  [171314, "Ghee (clarified butter)", "fats", ["ghee", "toop", "tup", "desi ghee", "clarified butter"]],
  [172179, "Cottage cheese, creamed", "dairy", ["cottage cheese"]],
  [170845, "Mozzarella, whole milk", "dairy", ["mozzarella", "pizza cheese"]],
  [173177, "Whey protein isolate powder", "supplements", ["whey", "whey protein", "protein powder", "whey isolate"]],
  [173424, "Egg, whole, hard-boiled", "eggs-meat-fish", ["boiled egg", "anda", "ande", "egg boiled", "hard boiled egg"]],
  [171287, "Egg, whole, raw", "eggs-meat-fish", ["egg", "eggs", "raw egg"]],
  [172183, "Egg white, raw", "eggs-meat-fish", ["egg white", "egg whites"]],
  // Meat and fish
  [171477, "Chicken breast, roasted", "eggs-meat-fish", ["chicken breast", "chicken", "murgh", "kombdi"]],
  [172388, "Chicken thigh, roasted", "eggs-meat-fish", ["chicken thigh"]],
  [175304, "Goat meat, roasted", "eggs-meat-fish", ["mutton", "goat meat", "gosht", "bakra"]],
  [175177, "Tilapia, cooked", "eggs-meat-fish", ["tilapia", "fish"]],
  [175180, "Shrimp, cooked", "eggs-meat-fish", ["prawns", "shrimp", "kolambi", "jhinga"]],
  // Fats and oils
  [171411, "Soybean oil", "fats", ["soybean oil", "soyabean oil", "refined oil", "cooking oil", "oil"]],
  [171017, "Sunflower oil", "fats", ["sunflower oil"]],
  [171410, "Peanut (groundnut) oil", "fats", ["groundnut oil", "peanut oil", "shengdana tel", "moongphali tel"]],
  [172337, "Mustard oil", "fats", ["mustard oil", "sarson ka tel", "mohari tel"]],
  // Sweeteners and beverages
  [169655, "Sugar, white", "sweets", ["sugar", "sakhar", "cheeni", "chini", "white sugar"]],
  [168833, "Sugar, brown", "sweets", ["brown sugar"]],
  [173227, "Tea, black, brewed (no milk, no sugar)", "beverages", ["tea", "chai", "black tea", "chaha", "plain tea"]],
  [171890, "Coffee, brewed (no milk, no sugar)", "beverages", ["coffee", "black coffee"]],
  // Fruit
  [173944, "Banana", "fruit", ["banana", "kela", "keli"]],
  [171688, "Apple, with skin", "fruit", ["apple", "seb", "safarchand"]],
  [169910, "Mango", "fruit", ["mango", "aam", "amba"]],
  [169926, "Papaya", "fruit", ["papaya", "papita", "papai"]],
  [173044, "Guava", "fruit", ["guava", "amrood", "peru"]],
  [169097, "Orange", "fruit", ["orange", "santra", "narangi", "santre"]],
  [167765, "Watermelon", "fruit", ["watermelon", "tarbooz", "kalingad"]],
  [174683, "Grapes", "fruit", ["grapes", "angoor", "draksha"]],
  [169124, "Pineapple", "fruit", ["pineapple", "ananas"]],
  [169134, "Pomegranate", "fruit", ["pomegranate", "anar", "dalimb", "dalimba"]],
  [168191, "Dates, medjool", "fruit", ["dates", "khajoor", "khajur"]],
  // Nuts and seeds
  [173806, "Peanuts, dry-roasted, unsalted", "nuts-seeds", ["peanuts", "shengdana", "shengdane", "moongphali", "groundnuts"]],
  [172430, "Peanuts, raw", "nuts-seeds", ["raw peanuts"]],
  [172470, "Peanut butter, smooth, unsalted", "nuts-seeds", ["peanut butter"]],
  [170567, "Almonds", "nuts-seeds", ["almonds", "badam"]],
  [170162, "Cashews, raw", "nuts-seeds", ["cashews", "kaju", "cashew nuts"]],
  [170150, "Sesame seeds", "nuts-seeds", ["sesame", "til", "teel"]],
  [169414, "Flaxseed", "nuts-seeds", ["flaxseed", "alsi", "javas", "linseed"]],
  [170169, "Coconut, raw", "nuts-seeds", ["coconut", "nariyal", "naral", "fresh coconut"]],
  // Vegetables
  [170440, "Potato, boiled, no skin", "vegetables", ["potato", "aloo", "batata", "boiled potato"]],
  [168482, "Sweet potato, raw", "vegetables", ["sweet potato", "shakarkand", "ratale", "ratala"]],
  [170000, "Onion, raw", "vegetables", ["onion", "pyaz", "pyaaz", "kanda"]],
  [170457, "Tomato, raw", "vegetables", ["tomato", "tamatar"]],
  [168462, "Spinach, raw", "vegetables", ["spinach", "palak"]],
  [169986, "Cauliflower, raw", "vegetables", ["cauliflower", "gobi", "phool gobi", "flower"]],
  [169975, "Cabbage, raw", "vegetables", ["cabbage", "patta gobi", "kobi"]],
  [169228, "Eggplant (brinjal), raw", "vegetables", ["brinjal", "baingan", "vangi", "vange", "eggplant"]],
  [169260, "Okra (bhindi), raw", "vegetables", ["okra", "bhindi", "bhendi", "ladyfinger", "lady finger"]],
  [168393, "Bitter gourd, raw", "vegetables", ["bitter gourd", "karela", "karle", "karli"]],
  [168409, "Cucumber, with peel", "vegetables", ["cucumber", "kheera", "kakdi", "kakadi"]],
  [170393, "Carrot, raw", "vegetables", ["carrot", "gajar"]],
  [170419, "Green peas, raw", "vegetables", ["peas", "matar", "vatana", "green peas"]],
  [169961, "Green beans, raw", "vegetables", ["green beans", "french beans", "farasbi"]],
  [170427, "Capsicum (green bell pepper), raw", "vegetables", ["capsicum", "shimla mirch", "bell pepper", "dhobli mirchi"]],
  [169230, "Garlic, raw", "vegetables", ["garlic", "lehsun", "lahsun", "lasun"]],
  [169231, "Ginger root, raw", "vegetables", ["ginger", "adrak", "aale"]],
  [169997, "Coriander leaves, raw", "vegetables", ["coriander", "dhania", "kothimbir", "cilantro"]],
  [168385, "Amaranth leaves, raw", "vegetables", ["amaranth leaves", "chaulai", "math", "rajgira leaves"]],
  [168416, "Drumstick (moringa) leaves, raw", "vegetables", ["moringa leaves", "drumstick leaves", "shevga pane", "sahjan patta"]],
  // Other
  [173468, "Salt, table", "other", ["salt", "namak", "meeth"]],
];

const NUTRIENTS = {
  1008: "calories", 1003: "protein", 1005: "carbs", 1004: "fat", 1079: "fiber",
  2000: "sugar", 1235: "addedSugar", 1258: "saturatedFat", 1093: "sodium", 1092: "potassium",
  1087: "calcium", 1089: "iron", 1090: "magnesium", 1095: "zinc", 1106: "vitaminA",
  1178: "vitaminB12", 1162: "vitaminC", 1114: "vitaminD",
};

function parseCsvLine(line) {
  const out = [];
  let cur = "";
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (c === '"') q = false;
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === ",") { out.push(cur); cur = ""; }
    else cur += c;
  }
  out.push(cur);
  return out;
}

async function scan(file, onRow) {
  const rl = createInterface({ input: createReadStream(resolve(dir, file)), crlfDelay: Infinity });
  let header = null;
  for await (const line of rl) {
    const cells = parseCsvLine(line);
    if (!header) { header = cells; continue; }
    onRow(Object.fromEntries(header.map((h, i) => [h, cells[i]])));
  }
}

const wanted = new Set(FOODS.map((f) => String(f[0])));
const description = new Map();
const nutrients = new Map();
const portions = new Map();
const units = new Map();

await scan("food.csv", (r) => { if (wanted.has(r.fdc_id)) description.set(r.fdc_id, r.description); });
await scan("measure_unit.csv", (r) => units.set(r.id, r.name));
await scan("food_nutrient.csv", (r) => {
  if (!wanted.has(r.fdc_id) || !NUTRIENTS[r.nutrient_id]) return;
  const m = nutrients.get(r.fdc_id) ?? {};
  m[NUTRIENTS[r.nutrient_id]] = Number(r.amount);
  nutrients.set(r.fdc_id, m);
});
await scan("food_portion.csv", (r) => {
  if (!wanted.has(r.fdc_id)) return;
  const unit = r.measure_unit_id === "9999" ? "" : units.get(r.measure_unit_id) ?? "";
  const label = [r.amount, unit, r.portion_description, r.modifier].filter((x) => x && x !== "undetermined").join(" ").replace(/\s+/g, " ").trim();
  const grams = Number(r.gram_weight);
  if (!label || !(grams > 0)) return;
  const list = portions.get(r.fdc_id) ?? [];
  list.push({ label, amount: Number(r.amount) || 1, grams });
  portions.set(r.fdc_id, list);
});

const missing = FOODS.filter(([id]) => !description.has(String(id)) || typeof nutrients.get(String(id))?.calories !== "number");
if (missing.length) {
  console.error(`Not found, or without energy, in the dataset: ${missing.map((m) => m[0]).join(", ")}`);
  process.exit(1);
}

const records = FOODS.map(([id, name, category, aliases]) => {
  const k = String(id);
  const n = nutrients.get(k);
  const per100g = Object.fromEntries(Object.values(NUTRIENTS).map((key) => [key, typeof n[key] === "number" ? n[key] : null]));
  return { id: `usda-${id}`, fdcId: id, name, category, aliases, sourceDescription: description.get(k), per100g, portions: portions.get(k) ?? [] };
});

const header = `/* GENERATED by scripts/build-food-reference.mjs from USDA FoodData Central SR Legacy (April 2018).
 * Public domain (CC0 1.0). Do not edit by hand: every number is copied from the dataset.
 * Source: U.S. Department of Agriculture, Agricultural Research Service. FoodData Central, 2019. fdc.nal.usda.gov */
import type { ReferenceFoodRecord } from "./types";

export const REFERENCE_DATASET = { name: "USDA FoodData Central, SR Legacy", release: "2018-04", license: "Public domain (CC0 1.0)", url: "https://fdc.nal.usda.gov/" } as const;

export const REFERENCE_FOODS: ReferenceFoodRecord[] = `;
const out = resolve(root, "src/lib/nutrition/reference-foods.generated.ts");
writeFileSync(out, `${header}${JSON.stringify(records)};\n`);
const bytes = readFileSync(out).length;
console.log(`Wrote ${records.length} foods, ${records.reduce((a, r) => a + r.portions.length, 0)} portions (${Math.round(bytes / 1024)} KB).`);
