import { Document, Page, View, Text, StyleSheet } from "@react-pdf/renderer";
import { ORG_NAME } from "@/lib/org";
import { ReportModel, ReportTable } from "@/lib/reporting";
import { DetailGroup, GROUPED_DETAIL_COLUMNS } from "@/lib/reportLayout";

// Fixed column widths (points) on a landscape Letter page (~736pt usable).
// Detail: Date, Type, Code / Charge Code, Short Code, Funder, Hours.
const DETAIL_WIDTHS = [70, 80, 270, 90, 166, 60];
// Notes: Employee, Pay Period, Note about, Hours, Note (the note takes the rest).
const NOTES_WIDTHS = [120, 70, 80, 50, 416];

const styles = StyleSheet.create({
  page: { paddingVertical: 28, paddingHorizontal: 28, fontSize: 8, fontFamily: "Helvetica", color: "#0f172a" },
  title: { fontSize: 16, fontFamily: "Helvetica-Bold", color: "#1a3a6b" },
  subtitle: { fontSize: 9, color: "#64748b", marginTop: 2, marginBottom: 8 },
  h2: { fontSize: 11, fontFamily: "Helvetica-Bold", marginTop: 4, marginBottom: 4 },
  table: { width: "100%", borderTop: "0.5pt solid #cbd5e1" },
  row: { flexDirection: "row", borderBottom: "0.5pt solid #e2e8f0" },
  headerRow: { backgroundColor: "#1a3a6b" },
  zebra: { backgroundColor: "#f1f5f9" },
  cell: { paddingVertical: 3, paddingHorizontal: 4 },
  headerCell: { color: "#ffffff", fontFamily: "Helvetica-Bold" },
  empty: { paddingVertical: 6, paddingHorizontal: 4, fontStyle: "italic", color: "#94a3b8" },
  groupRow: { backgroundColor: "#e8eef7", borderBottom: "0.5pt solid #cbd5e1", marginTop: 4 },
  groupCell: { paddingVertical: 4, paddingHorizontal: 4, fontFamily: "Helvetica-Bold", color: "#1a3a6b" },
});

/**
 * The PDF Detail table: ONE table whose column header repeats on every page,
 * with a heading row per employee + pay period (name, email, period, status,
 * total hours) above that timesheet's daily rows. One table rather than one
 * per group, because a repeating ("fixed") header on several tables would
 * print every header on every page.
 */
function GroupedDetailTable({ groups, fontSize = 7 }: { groups: DetailGroup[]; fontSize?: number }) {
  return (
    <View style={styles.table}>
      <View style={[styles.row, styles.headerRow]} fixed>
        {GROUPED_DETAIL_COLUMNS.map((c, i) => (
          <Text key={i} style={[styles.cell, styles.headerCell, { width: DETAIL_WIDTHS[i], fontSize }]}>
            {c}
          </Text>
        ))}
      </View>
      {groups.length === 0 ? (
        <Text style={styles.empty}>(no data in range)</Text>
      ) : (
        groups.map((g, gi) => (
          <View key={gi}>
            {/* Keep the heading with at least its first rows on the same page. */}
            <View style={styles.groupRow} wrap={false} minPresenceAhead={40}>
              <Text style={[styles.groupCell, { fontSize: fontSize + 1 }]}>
                {`${g.employee}  ·  ${g.email}  ·  Pay period ${g.period}  ·  ${g.status}  ·  ${g.totalHours.toFixed(2)} hrs`}
              </Text>
            </View>
            {g.rows.map((r, ri) => (
              <View key={ri} style={[styles.row, ri % 2 === 1 ? styles.zebra : {}]} wrap={false}>
                {r.map((cell, ci) => (
                  <Text
                    key={ci}
                    style={[
                      styles.cell,
                      { width: DETAIL_WIDTHS[ci], fontSize, textAlign: typeof cell === "number" ? "right" : "left" },
                    ]}
                  >
                    {typeof cell === "number" ? cell.toFixed(2) : String(cell ?? "")}
                  </Text>
                ))}
              </View>
            ))}
          </View>
        ))
      )}
    </View>
  );
}

function Table({ table, widths, fontSize = 8 }: { table: ReportTable; widths?: number[]; fontSize?: number }) {
  const colStyle = (i: number) => (widths ? { width: widths[i] } : { flex: 1 });
  return (
    <View style={styles.table}>
      {/* Header repeats on every page the table spans */}
      <View style={[styles.row, styles.headerRow]} fixed>
        {table.columns.map((c, i) => (
          <Text key={i} style={[styles.cell, styles.headerCell, colStyle(i), { fontSize }]}>
            {c}
          </Text>
        ))}
      </View>
      {table.rows.length === 0 ? (
        <Text style={styles.empty}>(no data in range)</Text>
      ) : (
        table.rows.map((r, ri) => (
          <View key={ri} style={[styles.row, ri % 2 === 1 ? styles.zebra : {}]} wrap={false}>
            {r.map((cell, ci) => (
              <Text
                key={ci}
                style={[
                  styles.cell,
                  colStyle(ci),
                  { fontSize, textAlign: typeof cell === "number" ? "right" : "left" },
                ]}
              >
                {typeof cell === "number" ? cell.toFixed(2) : String(cell ?? "")}
              </Text>
            ))}
          </View>
        ))
      )}
    </View>
  );
}

export interface LoeExportTables {
  byCode: ReportTable;
  byEmployee: ReportTable;
  note: string;
}

export function ReportDocument({
  model,
  granularity,
  loe,
}: {
  model: ReportModel;
  granularity: "summary" | "detail";
  loe?: LoeExportTables;
}) {
  const metaTable: ReportTable = { columns: ["Field", "Value"], rows: model.meta };

  return (
    <Document title={`${ORG_NAME}: Timesheet Export`}>
      {/* Page 1: title + metadata */}
      <Page size="LETTER" style={styles.page}>
        <Text style={styles.title}>{ORG_NAME}: Timesheet Export</Text>
        <Text style={styles.subtitle}>
          Per 2 CFR 200.430, hours reflect actual time worked. Retain for a minimum of 7 years.
        </Text>
        <Text style={styles.h2}>Export details</Text>
        <Table table={metaTable} widths={[150, 360]} />
      </Page>

      {/* Page 2: summary */}
      <Page size="LETTER" style={styles.page}>
        <Text style={styles.h2}>Summary — hours by employee and code / charge code</Text>
        <Table table={model.summary} fontSize={8} />
      </Page>

      {/* Page 3+: detail (landscape), only when requested. Grouped by employee
          and pay period; the notes follow in their own section, each printed once. */}
      {granularity === "detail" && (
        <Page size="LETTER" orientation="landscape" style={styles.page}>
          <Text style={styles.h2}>Detail — daily line items by employee and pay period</Text>
          <GroupedDetailTable groups={model.detailGroups} fontSize={7} />
        </Page>
      )}

      {/* Notes (landscape), with Detail only: each timesheet note once. */}
      {granularity === "detail" && (
        <Page size="LETTER" orientation="landscape" style={styles.page}>
          <Text style={styles.h2}>Notes — by employee and pay period</Text>
          <Text style={styles.subtitle}>
            Each timesheet note once. Hours are those the note covers within this export&apos;s date range and filters.
          </Text>
          <Table table={model.notes} widths={NOTES_WIDTHS} fontSize={7} />
        </Page>
      )}

      {/* LOE allowed-vs-actual (landscape), only when requested */}
      {loe && (
        <Page size="LETTER" orientation="landscape" style={styles.page}>
          <Text style={styles.h2}>LOE — allowed vs actual (org-wide by project code)</Text>
          <Table table={loe.byCode} fontSize={8} />
          <Text style={[styles.subtitle, { marginTop: 8 }]}>{loe.note}</Text>
          <Text style={[styles.h2, { marginTop: 8 }]}>LOE — by employee &amp; project code</Text>
          <Table table={loe.byEmployee} fontSize={7} />
        </Page>
      )}
    </Document>
  );
}
