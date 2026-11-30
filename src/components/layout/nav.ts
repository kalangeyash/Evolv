import {
  Activity,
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
    id: "main",
    label: "Main",
    items: [
      { href: "/", label: "Overview", icon: LayoutDashboard, keywords: ["dashboard", "home", "today"] },
      { href: "/nutrition/", label: "Nutrition", icon: ChartPie, keywords: ["calories", "macros", "protein", "carbs", "fat", "fiber"] },
      { href: "/journal/", label: "Food Journal", short: "Journal", icon: NotebookPen, keywords: ["meals", "food", "log", "diary"] },
      { href: "/workouts/", label: "Training", icon: Dumbbell, keywords: ["workouts", "strength", "exercise", "sets", "lifts", "pr"] },
      { href: "/activity/", label: "Activity", icon: Activity, keywords: ["steps", "move", "apple watch", "stand", "distance"] },
      { href: "/body/", label: "Body Analytics", short: "Body", icon: Scale, keywords: ["weight", "measurements", "waist", "bmi", "body fat"] },
      { href: "/sleep/", label: "Sleep & Recovery", short: "Sleep", icon: MoonStar, keywords: ["sleep", "hrv", "resting heart rate", "recovery", "rem", "deep"] },
      { href: "/progress/", label: "Insights", icon: TrendingUp, keywords: ["progress", "trends", "recomposition", "energy balance"] },
      { href: "/reports/", label: "Reports", icon: FileText, keywords: ["weekly", "monthly", "summary", "export", "print"] },
      { href: "/calendar/", label: "History & Calendar", short: "History", icon: CalendarDays, keywords: ["calendar", "history", "heatmap", "past"] },
    ],
  },
  {
    id: "personal",
    label: "Personal",
    items: [
      { href: "/import/", label: "Import Report", short: "Import", icon: ClipboardPaste, keywords: ["paste", "gemini", "report"] },
      { href: "/goals/", label: "Goals & Targets", short: "Goals", icon: Target, keywords: ["targets", "habits"] },
      { href: "/profile/", label: "Profile", icon: UserRound, keywords: ["height", "age", "personal details"] },
      { href: "/account/", label: "Account", icon: KeyRound, keywords: ["email", "password", "sign out", "sessions", "devices"] },
      { href: "/settings/", label: "Settings", icon: Settings, keywords: ["theme", "preferences", "units", "widgets"] },
      { href: "/integrations/", label: "Integrations", icon: HeartPulse, keywords: ["apple health", "healthkit", "sync", "iphone", "evolv sync", "sync center", "apple watch"] },
      { href: "/data/", label: "Data Management", short: "Data", icon: Database, keywords: ["backup", "restore", "export", "csv", "json", "delete"] },
    ],
  },
];

export const ALL_NAV: NavItem[] = NAV_GROUPS.flatMap((g) => g.items);

/** Mobile bottom bar, around the central quick-add button. */
export const MOBILE_PRIMARY: string[] = ["/", "/journal/"];
export const MOBILE_SECONDARY: string[] = ["/workouts/"];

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
