const { useMemo, useState } = React;
const {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} = Recharts;

const YEARS = ["2020", "2021", "2022", "2023", "2024"];
const REQUIRED_FIELDS = ["Geographic Area", ...YEARS];
const PALETTE = ["#0f766e", "#d97706", "#334155", "#dc2626", "#7c3aed", "#16a34a"];

function formatNumber(value) {
  return new Intl.NumberFormat("en-US").format(Math.round(value || 0));
}

function formatCompact(value) {
  return new Intl.NumberFormat("en-US", {
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(value || 0);
}

function formatPercent(value) {
  return `${value >= 0 ? "+" : ""}${value.toFixed(1)}%`;
}

function cleanName(value) {
  return value.replace(/^\.+/, "").trim();
}

function parseNumber(value) {
  const normalized = String(value ?? "").replace(/,/g, "").trim();
  if (!normalized) {
    return NaN;
  }
  return Number(normalized);
}

function parseCSV(text) {
  const rows = [];
  let row = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    const next = text[i + 1];

    if (char === '"') {
      if (inQuotes && next === '"') {
        cell += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }

    if (char === "," && !inQuotes) {
      row.push(cell);
      cell = "";
      continue;
    }

    if ((char === "\n" || char === "\r") && !inQuotes) {
      if (char === "\r" && next === "\n") {
        i += 1;
      }
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
      continue;
    }

    cell += char;
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }

  return rows.filter((currentRow) => currentRow.some((value) => String(value).trim() !== ""));
}

function decodeFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Unable to read the uploaded file."));
    reader.onload = () => {
      try {
        const bytes = new Uint8Array(reader.result);
        try {
          resolve(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
        } catch {
          resolve(new TextDecoder("windows-1252").decode(bytes));
        }
      } catch {
        reject(new Error("The file could not be decoded as CSV text."));
      }
    };
    reader.readAsArrayBuffer(file);
  });
}

function normalizeMetroDataset(rows) {
  const headerIndex = rows.findIndex((row) => row[0]?.trim() === "Geographic Area");
  if (headerIndex === -1 || !rows[headerIndex + 1]) {
    throw new Error(
      "Expected a Census-style header row with 'Geographic Area' followed by 2020-2024 year columns."
    );
  }

  const yearRow = rows[headerIndex + 1];
  const yearStartIndex = yearRow.findIndex((value) => value?.trim() === "2020");
  if (yearStartIndex === -1) {
    throw new Error("Could not find the 2020-2024 year columns in the uploaded CSV.");
  }

  const parsed = [];
  for (const row of rows.slice(headerIndex + 2)) {
    if (!row.length) {
      continue;
    }

    const geographicArea = cleanName(row[0] || "");
    if (!geographicArea || !geographicArea.includes("Metro Area")) {
      continue;
    }

    const yearlyValues = YEARS.map((year, offset) => {
      const value = parseNumber(row[yearStartIndex + offset]);
      return [year, value];
    });

    if (yearlyValues.some(([, value]) => Number.isNaN(value))) {
      continue;
    }

    const stateMatch = geographicArea.match(/,\s([A-Z]{2}(?:-[A-Z]{2})*)\sMetro Area$/);
    const state = stateMatch ? stateMatch[1] : "Multi-State";
    const metro = geographicArea.replace(/,\s[A-Z]{2}(?:-[A-Z]{2})*\sMetro Area$/, "");
    const metroValues = Object.fromEntries(yearlyValues);
    const growthAbs = metroValues["2024"] - metroValues["2020"];
    const growthPct = metroValues["2020"] ? (growthAbs / metroValues["2020"]) * 100 : 0;

    parsed.push({
      ...metroValues,
      "Geographic Area": geographicArea,
      metro,
      state,
      growthAbs,
      growthPct,
      trend: growthAbs >= 0 ? "Growing" : "Declining",
    });
  }

  if (!parsed.length) {
    throw new Error(
      `No metro rows were found. Expected fields: ${REQUIRED_FIELDS.join(", ")}.`
    );
  }

  return parsed;
}

function buildStateShare(data) {
  const totals = new Map();
  data.forEach((row) => {
    totals.set(row.state, (totals.get(row.state) || 0) + row["2024"]);
  });

  return [...totals.entries()]
    .map(([state, population]) => ({ state, population }))
    .sort((a, b) => b.population - a.population)
    .slice(0, 6);
}

function buildTrendSeries(data) {
  const topMetros = data
    .slice()
    .sort((a, b) => b["2024"] - a["2024"])
    .slice(0, 5);

  return YEARS.map((year) => {
    const row = { year };
    topMetros.forEach((metro) => {
      row[metro.metro] = metro[year];
    });
    return row;
  });
}

function exportCsv(rows) {
  const header = ["Metro Area", "State", ...YEARS, "Growth (2020-2024)", "Growth %"];
  const body = rows.map((row) => [
    row.metro,
    row.state,
    ...YEARS.map((year) => row[year]),
    row.growthAbs,
    row.growthPct.toFixed(2),
  ]);
  const csv = [header, ...body]
    .map((currentRow) =>
      currentRow
        .map((cell) => `"${String(cell ?? "").replace(/"/g, '""')}"`)
        .join(",")
    )
    .join("\n");

  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "filtered-metro-population.csv";
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function App() {
  const [data, setData] = useState([]);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [stateFilter, setStateFilter] = useState("All");
  const [trendFilter, setTrendFilter] = useState("All");
  const [sizeFilter, setSizeFilter] = useState("All");
  const [search, setSearch] = useState("");

  const states = useMemo(() => {
    const uniqueStates = [...new Set(data.map((row) => row.state))];
    return uniqueStates.sort((a, b) => a.localeCompare(b));
  }, [data]);

  const filteredData = useMemo(() => {
    return data.filter((row) => {
      const matchesState = stateFilter === "All" || row.state === stateFilter;
      const matchesTrend = trendFilter === "All" || row.trend === trendFilter;
      const matchesSize =
        sizeFilter === "All" ||
        (sizeFilter === "Large (1M+)" && row["2024"] >= 1_000_000) ||
        (sizeFilter === "Mid (250k-999k)" && row["2024"] >= 250_000 && row["2024"] < 1_000_000) ||
        (sizeFilter === "Small (<250k)" && row["2024"] < 250_000);
      const term = search.trim().toLowerCase();
      const matchesSearch =
        !term ||
        row.metro.toLowerCase().includes(term) ||
        row.state.toLowerCase().includes(term) ||
        row["Geographic Area"].toLowerCase().includes(term);

      return matchesState && matchesTrend && matchesSize && matchesSearch;
    });
  }, [data, search, sizeFilter, stateFilter, trendFilter]);

  const sortedTableData = useMemo(() => {
    return filteredData.slice().sort((a, b) => b["2024"] - a["2024"]);
  }, [filteredData]);

  const kpis = useMemo(() => {
    const count = filteredData.length;
    const totalPopulation = filteredData.reduce((sum, row) => sum + row["2024"], 0);
    const avgGrowth = count
      ? filteredData.reduce((sum, row) => sum + row.growthPct, 0) / count
      : 0;
    const fastestGrowth = filteredData
      .slice()
      .sort((a, b) => b.growthPct - a.growthPct)[0];

    return {
      count,
      totalPopulation,
      avgGrowth,
      fastestGrowth,
    };
  }, [filteredData]);

  const topPopulation = useMemo(() => {
    return filteredData
      .slice()
      .sort((a, b) => b["2024"] - a["2024"])
      .slice(0, 10)
      .map((row) => ({
        metro: row.metro,
        population: row["2024"],
      }));
  }, [filteredData]);

  const stateShare = useMemo(() => buildStateShare(filteredData), [filteredData]);
  const trendSeries = useMemo(() => {
    const topMetros = filteredData
      .slice()
      .sort((a, b) => b["2024"] - a["2024"])
      .slice(0, 5);
    return {
      series: topMetros,
      rows: buildTrendSeries(filteredData),
    };
  }, [filteredData]);

  const insights = useMemo(() => {
    if (!filteredData.length) {
      return [];
    }

    const biggest = filteredData.slice().sort((a, b) => b["2024"] - a["2024"])[0];
    const fastest = filteredData.slice().sort((a, b) => b.growthPct - a.growthPct)[0];
    const declining = filteredData.filter((row) => row.growthAbs < 0).length;

    return [
      {
        title: "Largest Metro In View",
        text: `${biggest.metro} leads the current selection with ${formatCompact(biggest["2024"])} residents in 2024.`,
      },
      {
        title: "Fastest Percentage Growth",
        text: `${fastest.metro} grew ${formatPercent(fastest.growthPct)} from 2020 to 2024.`,
      },
      {
        title: "Overall Direction",
        text: `${declining} of ${filteredData.length} filtered metros declined over the period, while the rest expanded.`,
      },
    ];
  }, [filteredData]);

  async function handleUpload(event) {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }

    setError("");
    setStatus("Reading CSV...");

    try {
      const text = await decodeFile(file);
      const rows = parseCSV(text);
      const normalized = normalizeMetroDataset(rows);
      setData(normalized);
      setStatus(`Loaded ${normalized.length} rows and ${REQUIRED_FIELDS.length} columns`);
      setStateFilter("All");
      setTrendFilter("All");
      setSizeFilter("All");
      setSearch("");
    } catch (uploadError) {
      setData([]);
      setStatus("");
      setError(
        uploadError instanceof Error
          ? uploadError.message
          : "The CSV could not be processed."
      );
    } finally {
      event.target.value = "";
    }
  }

  return (
    <div className="app-shell">
      <header className="hero">
        <div className="hero-top">
          <div>
            <span className="eyebrow">U.S. Metro Population Dashboard</span>
            <h1>Track population scale and growth across metropolitan areas.</h1>
            <p>
              Upload the Census metro population CSV to compare 2020 through 2024
              population estimates, isolate market segments, and surface the metros
              growing fastest.
            </p>
          </div>
          <div className="hero-meta">
            <div className="meta-card">
              <div className="meta-label">Target audience</div>
              <div className="meta-value">Planning and market analysis teams</div>
            </div>
            <div className="meta-card">
              <div className="meta-label">Dashboard story</div>
              <div className="meta-value">Where metro growth is concentrating in 2024</div>
            </div>
          </div>
        </div>
      </header>

      <section className="upload-panel">
        <div className="panel-header">
          <div>
            <h2>Load Dataset</h2>
            <div className="panel-subtext">
              Use the Census CSV you provided. The parser expects a "Geographic Area"
              field and 2020-2024 population columns.
            </div>
          </div>
          <div className="upload-actions">
            <label className="file-input">
              <input type="file" accept=".csv,text/csv" onChange={handleUpload} />
              Upload CSV
            </label>
            <button
              className="button secondary"
              type="button"
              onClick={() => exportCsv(sortedTableData)}
              disabled={!sortedTableData.length}
            >
              Export Filtered CSV
            </button>
          </div>
        </div>

        <div className="status-row">
          {status ? (
            <div className="status-pill">
              <strong>{status}</strong>
            </div>
          ) : (
            <div className="status-pill">
              <strong>No data loaded yet.</strong> Upload a CSV to render the dashboard.
            </div>
          )}
          {error ? <div className="status-pill error">{error}</div> : null}
        </div>
      </section>

      {!data.length ? (
        <div className="empty-state">
          Charts, KPIs, filters, and the searchable table appear after a valid CSV is
          uploaded and the dashboard confirms the loaded row and column counts.
        </div>
      ) : (
        <main className="dashboard-grid">
          <section className="section-card">
            <div className="section-header">
              <div>
                <h2>Interactive Filters</h2>
                <div className="section-subtext">
                  Narrow the dashboard by geography, growth direction, size tier, or
                  metro name.
                </div>
              </div>
            </div>
            <div className="controls-grid">
              <div className="control">
                <label htmlFor="stateFilter">State or territory</label>
                <select
                  id="stateFilter"
                  value={stateFilter}
                  onChange={(event) => setStateFilter(event.target.value)}
                >
                  <option value="All">All</option>
                  {states.map((state) => (
                    <option key={state} value={state}>
                      {state}
                    </option>
                  ))}
                </select>
              </div>
              <div className="control">
                <label htmlFor="trendFilter">Growth direction</label>
                <select
                  id="trendFilter"
                  value={trendFilter}
                  onChange={(event) => setTrendFilter(event.target.value)}
                >
                  <option value="All">All</option>
                  <option value="Growing">Growing</option>
                  <option value="Declining">Declining</option>
                </select>
              </div>
              <div className="control">
                <label htmlFor="sizeFilter">2024 size tier</label>
                <select
                  id="sizeFilter"
                  value={sizeFilter}
                  onChange={(event) => setSizeFilter(event.target.value)}
                >
                  <option value="All">All</option>
                  <option value="Large (1M+)">Large (1M+)</option>
                  <option value="Mid (250k-999k)">Mid (250k-999k)</option>
                  <option value="Small (<250k)">Small (&lt;250k)</option>
                </select>
              </div>
              <div className="control">
                <label htmlFor="search">Search metro table</label>
                <input
                  id="search"
                  type="search"
                  placeholder="Search metro or state"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                />
              </div>
            </div>
          </section>

          <section className="kpi-grid">
            <article className="kpi-card">
              <div className="kpi-label">Metros in current view</div>
              <div className="kpi-value">{formatNumber(kpis.count)}</div>
              <div className="kpi-foot">Filtered metro areas represented.</div>
            </article>
            <article className="kpi-card">
              <div className="kpi-label">Total 2024 population</div>
              <div className="kpi-value">{formatCompact(kpis.totalPopulation)}</div>
              <div className="kpi-foot">Combined population across the filtered set.</div>
            </article>
            <article className="kpi-card">
              <div className="kpi-label">Average growth since 2020</div>
              <div className="kpi-value">{formatPercent(kpis.avgGrowth)}</div>
              <div className="kpi-foot">Mean percentage change by metro area.</div>
            </article>
            <article className="kpi-card">
              <div className="kpi-label">Fastest-growing metro</div>
              <div className="kpi-value">
                {kpis.fastestGrowth ? kpis.fastestGrowth.metro : "N/A"}
              </div>
              <div className="kpi-foot">
                {kpis.fastestGrowth
                  ? `${formatPercent(kpis.fastestGrowth.growthPct)} from 2020 to 2024`
                  : "No metro selected."}
              </div>
            </article>
          </section>

          <section className="section-card">
            <div className="section-header">
              <div>
                <h2>Insights</h2>
                <div className="section-subtext">
                  These findings update immediately when filters or search terms change.
                </div>
              </div>
            </div>
            <div className="insights-grid">
              {insights.map((insight) => (
                <article className="insight" key={insight.title}>
                  <strong>{insight.title}</strong>
                  <span>{insight.text}</span>
                </article>
              ))}
            </div>
          </section>

          <section className="chart-grid">
            <article className="chart-card">
              <h3 className="chart-title">Top 10 metros by 2024 population</h3>
              <p className="chart-note">
                Bar chart of the largest metro areas in the current filtered view.
              </p>
              <div className="chart-wrap">
                <ResponsiveContainer>
                  <BarChart data={topPopulation} margin={{ top: 8, right: 8, left: 0, bottom: 46 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(24,33,38,0.1)" />
                    <XAxis
                      dataKey="metro"
                      angle={-28}
                      textAnchor="end"
                      interval={0}
                      height={84}
                      tick={{ fontSize: 11 }}
                    />
                    <YAxis tickFormatter={formatCompact} />
                    <Tooltip formatter={(value) => formatNumber(value)} />
                    <Legend />
                    <Bar dataKey="population" name="2024 population" radius={[8, 8, 0, 0]}>
                      {topPopulation.map((entry, index) => (
                        <Cell key={entry.metro} fill={PALETTE[index % PALETTE.length]} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </article>

            <article className="chart-card">
              <h3 className="chart-title">2024 metro population share by state</h3>
              <p className="chart-note">
                Pie chart of the six biggest state or territory totals in the current view.
              </p>
              <div className="chart-wrap">
                <ResponsiveContainer>
                  <PieChart>
                    <Tooltip formatter={(value) => formatNumber(value)} />
                    <Legend />
                    <Pie
                      data={stateShare}
                      dataKey="population"
                      nameKey="state"
                      innerRadius={70}
                      outerRadius={115}
                      paddingAngle={3}
                    >
                      {stateShare.map((entry, index) => (
                        <Cell key={entry.state} fill={PALETTE[index % PALETTE.length]} />
                      ))}
                    </Pie>
                  </PieChart>
                </ResponsiveContainer>
              </div>
            </article>

            <article className="chart-card full">
              <h3 className="chart-title">Population trend for the largest filtered metros</h3>
              <p className="chart-note">
                Line chart for the five largest metros remaining after filters are applied.
              </p>
              <div className="chart-wrap">
                <ResponsiveContainer>
                  <LineChart
                    data={trendSeries.rows}
                    margin={{ top: 8, right: 18, left: 0, bottom: 8 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(24,33,38,0.1)" />
                    <XAxis
                      type="category"
                      dataKey="year"
                      allowDuplicatedCategory={false}
                    />
                    <YAxis tickFormatter={formatCompact} />
                    <Tooltip formatter={(value) => formatNumber(value)} />
                    <Legend />
                    {trendSeries.series.map((series, index) => (
                      <Line
                        key={series.metro}
                        name={series.metro}
                        type="monotone"
                        dataKey={series.metro}
                        stroke={PALETTE[index % PALETTE.length]}
                        strokeWidth={3}
                        dot={{ r: 3 }}
                      />
                    ))}
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </article>
          </section>

          <section className="table-card">
            <h2>Searchable Metro Table</h2>
            <div className="table-toolbar">
              <p>
                Showing {formatNumber(sortedTableData.length)} metro areas after active
                filters and search.
              </p>
              <button
                className="button"
                type="button"
                onClick={() => exportCsv(sortedTableData)}
              >
                Export Current View
              </button>
            </div>
            <div className="table-shell">
              <table>
                <thead>
                  <tr>
                    <th>Metro Area</th>
                    <th>State</th>
                    <th>2020</th>
                    <th>2021</th>
                    <th>2022</th>
                    <th>2023</th>
                    <th>2024</th>
                    <th>Growth</th>
                    <th>Growth %</th>
                  </tr>
                </thead>
                <tbody>
                  {sortedTableData.map((row) => {
                    const term = search.trim().toLowerCase();
                    const isMatch =
                      term &&
                      (row.metro.toLowerCase().includes(term) ||
                        row.state.toLowerCase().includes(term));

                    return (
                      <tr key={row["Geographic Area"]} className={isMatch ? "match" : ""}>
                        <td>{row.metro}</td>
                        <td>{row.state}</td>
                        <td>{formatNumber(row["2020"])}</td>
                        <td>{formatNumber(row["2021"])}</td>
                        <td>{formatNumber(row["2022"])}</td>
                        <td>{formatNumber(row["2023"])}</td>
                        <td>{formatNumber(row["2024"])}</td>
                        <td>{formatNumber(row.growthAbs)}</td>
                        <td>{formatPercent(row.growthPct)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </main>
      )}
    </div>
  );
}

ReactDOM.createRoot(document.getElementById("root")).render(<App />);
