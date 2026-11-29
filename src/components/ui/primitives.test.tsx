import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DataTable, sortRows, type Column } from "./data-table";
import { MetricCard } from "./metric-card";
import { Sparkline } from "./sparkline";
import { Switch } from "./switch";

type Row = { id: string; name: string; kcal: number | null };
const rows: Row[] = [
  { id: "a", name: "Oats", kcal: 300 },
  { id: "b", name: "Dal", kcal: null },
  { id: "c", name: "Paneer", kcal: 450 },
];
const cols: Column<Row>[] = [
  { key: "name", header: "Food", value: (r) => r.name, primary: true, sortable: true },
  { key: "kcal", header: "Calories", value: (r) => r.kcal, numeric: true, sortable: true },
];

describe("sortRows", () => {
  it("sorts nulls last in both directions", () => {
    expect(sortRows(rows, cols, { key: "kcal", dir: "desc" }).map((r) => r.id)).toEqual(["c", "a", "b"]);
    expect(sortRows(rows, cols, { key: "kcal", dir: "asc" }).map((r) => r.id)).toEqual(["a", "c", "b"]);
  });
});

describe("DataTable", () => {
  it("renders missing values as a dash and sorts on header click", async () => {
    render(<DataTable rows={rows} columns={cols} rowKey={(r) => r.id} caption="Foods" />);
    const table = screen.getByRole("table");
    expect(within(table).getAllByText("—")).toHaveLength(1);
    await userEvent.click(within(table).getByRole("button", { name: /calories/i }));
    const header = within(table).getByRole("columnheader", { name: /calories/i });
    expect(header).toHaveAttribute("aria-sort", "descending");
    const firstCells = within(table).getAllByRole("row").slice(1).map((r) => within(r).getAllByRole("cell")[0].textContent);
    expect(firstCells).toEqual(["Paneer", "Oats", "Dal"]);
  });

  it("shows the empty message when there are no rows", () => {
    render(<DataTable rows={[]} columns={cols} rowKey={(r) => r.id} caption="Foods" empty="Nothing yet" />);
    expect(screen.getByText("Nothing yet")).toBeInTheDocument();
  });
});

describe("MetricCard", () => {
  it("shows Not logged for a missing value, never zero", () => {
    render(<MetricCard label="Protein" value={null} unit="g" target={150} />);
    expect(screen.getByText("Not logged")).toBeInTheDocument();
    expect(screen.getByText("Nothing logged yet")).toBeInTheDocument();
  });

  it("shows target, remaining and completion", () => {
    render(<MetricCard label="Protein" value={120} unit="g" target={150} />);
    expect(screen.getByText("30 g to go")).toBeInTheDocument();
    expect(screen.getByText("80%")).toBeInTheDocument();
  });

  it("labels a met target with text, not colour alone", () => {
    render(<MetricCard label="Steps" value={11000} target={10000} />);
    expect(screen.getByText("Met")).toBeInTheDocument();
    expect(screen.getByText("1,000 past target")).toBeInTheDocument();
  });

  it("describes the comparison period", () => {
    render(<MetricCard label="Steps" value={9000} compare={{ value: 8000, label: "yesterday", goodDirection: "up" }} />);
    expect(screen.getByText("+1,000")).toBeInTheDocument();
    expect(screen.getByText("vs yesterday")).toBeInTheDocument();
  });

  it("says when there is nothing to compare against", () => {
    render(<MetricCard label="Steps" value={9000} compare={{ value: null, label: "yesterday" }} />);
    expect(screen.getByText("No yesterday value to compare")).toBeInTheDocument();
  });
});

describe("Sparkline", () => {
  it("summarises logged days for screen readers", () => {
    render(
      <Sparkline
        label="Weight"
        points={[
          { label: "1 Nov", value: 90 },
          { label: "2 Nov", value: null },
          { label: "3 Nov", value: 89.5 },
        ]}
      />,
    );
    expect(screen.getByRole("img")).toHaveAccessibleName(/2 of 3 days logged.*latest 89.5 on 3 Nov/);
  });

  it("renders nothing with fewer than two values", () => {
    const { container } = render(<Sparkline label="x" points={[{ label: "a", value: 1 }, { label: "b", value: null }]} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe("Switch", () => {
  it("toggles with switch semantics", async () => {
    let v = false;
    render(<Switch checked={v} onChange={(n) => (v = n)} label="Show widget" />);
    const sw = screen.getByRole("switch", { name: "Show widget" });
    expect(sw).toHaveAttribute("aria-checked", "false");
    await userEvent.click(sw);
    expect(v).toBe(true);
  });
});
