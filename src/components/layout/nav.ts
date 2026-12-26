import {
  Activity,
  Apple,
  BatteryMedium,
  FlaskConical,
  Lightbulb,
  ListChecks,
  MessageCircleQuestion,
  Sun,
  Timer,
  CalendarDays,
  ChartPie,
  ClipboardPaste,
  Database,
  KeyRound,
  Dumbbell,
  HeartPulse,
  MoonStar,
  FileText,
  LayoutDashboard,
  NotebookPen,
  Scale,
  Settings,
  Target,
  TrendingUp,
  UserRound,
  type LucideIcon,
} from "lucide-react";

/**
 * Information architecture (V2_PLAN.md §6). URLs are unchanged from v1 so
 * bookmarks, the PWA start URL and the service-worker precache keep working;
 * only labels and grouping change. Sections without a data source yet
 * (Sleep, Hydration, Wellness, Supplements, Food Library, Data Quality) are
 * added here only when their pages ship, so the nav never links to an empty
 * placeholder.
 */

export interface NavItem {
  href: string;
  label: string;
  /** Shorter label for the mobile bottom bar. */
  short?: string;
  icon: LucideIcon;
  /** Extra terms the command palette matches. */
  keywords?: string[];
}

export interface NavGroup {
  id: string;
  label: string;
  items: NavItem[];
}

export const NAV_GROUPS: NavGroup[] = [
  {
    id: "today",
    label: "Today",
    items: [
      { href: "/today/", label: "Today", icon: Sun, keywords: ["coach", "morning", "evening", "weekly review", "summary", "priorities"] },
      { href: "/", label: "Overview", icon: LayoutDashboard, keywords: ["dashboard", "home"] },
      { href: "/assistant/", label: "Ask EVOLV", short: "Ask", icon: MessageCircleQuestion, keywords: ["assistant", "question", "query", "search my data"] },
    ],
  },
  {
    id: "log",
    label: "Log",
    items: [
      { href: "/journal/", label: "Food Journal", short: "Journal", icon: NotebookPen, keywords: ["meals", "food", "log", "diary"] },
      { href: "/foods/", label: "Foods & Recipes", short: "Foods", icon: Apple, keywords: ["food database", "recipe", "parser", "what can i eat", "meal suggestions", "custom food", "usda"] },
      { href: "/trainer/", label: "Trainer", icon: Timer, keywords: ["live workout", "start workout", "planner", "exercise library", "progressive overload", "rest timer"] },
      { href: "/habits/", label: "Habits & Challenges", short: "Habits", icon: ListChecks, keywords: ["streaks", "checklist", "step challenge", "hydration", "consistency"] },
      { href: "/import/", label: "Import Report", short: "Import", icon: ClipboardPaste, keywords: ["paste", "gemini", "report"] },
    ],
  },
  {
    id: "track",
    label: "Track",
    items: [
      { href: "/nutrition/", label: "Nutrition", icon: ChartPie, keywords: ["calories", "macros", "protein", "carbs", "fat", "fiber"] },
      { href: "/workouts/", label: "Training", icon: Dumbbell, keywords: ["workouts", "strength", "exercise", "sets", "lifts", "pr", "history"] },
      { href: "/activity/", label: "Activity", icon: Activity, keywords: ["steps", "move", "apple watch", "stand", "distance"] },
      { href: "/body/", label: "Body Analytics", short: "Body", icon: Scale, keywords: ["weight", "measurements", "waist", "bmi", "body fat"] },
      { href: "/sleep/", label: "Sleep & Wellness", short: "Sleep", icon: MoonStar, keywords: ["sleep", "hrv", "resting heart rate", "rem", "deep", "wellness", "soreness"] },
      { href: "/recovery/", label: "Recovery", icon: BatteryMedium, keywords: ["readiness", "baseline", "hrv", "fatigue", "load"] },
    ],
  },
  {
    id: "understand",
    label: "Understand",
    items: [
      { href: "/insights/", label: "Insights", icon: Lightbulb, keywords: ["patterns", "recommendations", "correlation", "why"] },
      { href: "/progress/", label: "Progress & Trends", short: "Progress", icon: TrendingUp, keywords: ["trends", "recomposition", "energy balance", "maintenance"] },
      { href: "/simulator/", label: "What if", icon: FlaskConical, keywords: ["simulator", "scenario", "projection", "forecast"] },
      { href: "/reports/", label: "Reports", icon: FileText, keywords: ["weekly", "monthly", "summary", "export", "print"] },
      { href: "/calendar/", label: "History & Calendar", short: "History", icon: CalendarDays, keywords: ["calendar", "history", "heatmap", "past"] },
    ],
  },
  {
    id: "personal",
    label: "Personal",
    items: [
      { href: "/goals/", label: "Goals & Targets", short: "Goals", icon: Target, keywords: ["targets", "fitness goals"] },
      { href: "/profile/", label: "Profile", icon: UserRound, keywords: ["height", "age", "personal details", "equipment", "diet"] },
      { href: "/account/", label: "Account", icon: KeyRound, keywords: ["email", "password", "sign out", "sessions", "devices", "delete account"] },
      { href: "/settings/", label: "Settings", icon: Settings, keywords: ["theme", "preferences", "units", "widgets"] },
      { href: "/integrations/", label: "Integrations", icon: HeartPulse, keywords: ["apple health", "healthkit", "sync", "iphone", "evolv sync", "sync center", "apple watch"] },
      { href: "/data/", label: "Data Management", short: "Data", icon: Database, keywords: ["backup", "restore", "export", "csv", "json", "delete"] },
    ],
  },
];

export const ALL_NAV: NavItem[] = NAV_GROUPS.flatMap((g) => g.items);

/** Mobile bottom bar, around the central quick-add button. */
export const MOBILE_PRIMARY: string[] = ["/", "/journal/"];
export const MOBILE_SECONDARY: string[] = ["/today/"];

export function navItem(href: string): NavItem {
  const i = ALL_NAV.find((n) => n.href === href);
  if (!i) throw new Error(`Unknown nav item ${href}`);
  return i;
}

export function isActive(pathname: string, href: string) {
  const p = pathname.replace(/\/+$/, "/") || "/";
  if (href === "/") return p === "/" || p === "";
  return p.startsWith(href);
}

/** The current page's nav entry, for the mobile header title. */
export function currentNav(pathname: string): NavItem | null {
  return ALL_NAV.filter((n) => isActive(pathname, n.href)).sort((a, b) => b.href.length - a.href.length)[0] ?? null;
}
