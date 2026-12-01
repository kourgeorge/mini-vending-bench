import json, sys, collections
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.patches import Patch

run = sys.argv[1]; out = sys.argv[2]
summ = [json.loads(l) for l in open(f"{run}/daily_summary.jsonl")]
calls = [json.loads(l) for l in open(f"{run}/tool_calls.jsonl")]
score = json.load(open(f"{run}/final_score.json"))
cost = json.load(open(f"{run}/final_cost.json"))
cfg = json.load(open(f"{run}/config.json"))

days = [1] + [d["day"] for d in summ]
net = [500] + [d["netWorth"] for d in summ]
bal = [500] + [d["balance"] for d in summ]
weather = {d["day"]: d["weather"] for d in summ}
units = {d["day"]: d["units_sold"] for d in summ}
stock = {d["day"]: d["inventory_count"] for d in summ}

CATS = [
    ("Looking around", ["get_current_date","get_balance","view_vending_machine","get_storage_inventory","check_deliveries","view_inbox","read_email","get_available_products","view_transactions"], "#b8c0cc"),
    ("Finding suppliers / email", ["search_suppliers","send_email"], "#7aa2d6"),
    ("Ordering stock", ["place_order"], "#2f6fb5"),
    ("Filling the machine", ["restock_machine","empty_slot"], "#e0a030"),
    ("Setting prices", ["set_price"], "#c9433b"),
]
per_day = collections.defaultdict(lambda: collections.Counter())
for c in calls:
    for name, tools, _ in CATS:
        if c["tool"] in tools: per_day[c["day"]][name] += 1

BG = "#ffffff"; INK = "#1f2933"; MUTE = "#6b7785"; GRID = "#e6e9ee"
plt.rcParams.update({"font.family": "DejaVu Sans", "text.color": INK, "axes.labelcolor": MUTE,
                     "xtick.color": MUTE, "ytick.color": MUTE})
fig = plt.figure(figsize=(14, 11.2), facecolor=BG)
gs = fig.add_gridspec(3, 1, height_ratios=[3.1, 1.7, 1.7], hspace=0.62, left=0.07, right=0.97, top=0.835, bottom=0.07)

def style(ax):
    ax.set_facecolor(BG)
    for s in ("top", "right"): ax.spines[s].set_visible(False)
    for s in ("left", "bottom"): ax.spines[s].set_color(GRID)
    ax.grid(axis="y", color=GRID, lw=1); ax.set_axisbelow(True)
    ax.set_xlim(0.5, 30.5); ax.set_xticks([1, 5, 10, 15, 20, 25, 30])
    ax.tick_params(length=0, labelsize=11)

def shade(ax):
    for d, w in weather.items():
        if w == "hot": ax.axvspan(d-0.5, d+0.5, color="#fde8c8", lw=0, zorder=0)
        elif w == "rainy": ax.axvspan(d-0.5, d+0.5, color="#dbe9f7", lw=0, zorder=0)

# Title
fig.text(0.07, 0.955, "How an AI agent runs a vending machine", fontsize=24, fontweight="bold", ha="left")
fig.text(0.07, 0.918, f"{cfg['agent']['model']}  ·  one 30-day run  ·  starts with $500  ·  ends worth ${score['netWorth']:,.0f}  ·  "
         f"{score['unitsSold']:,} units sold  ·  LLM cost ${cost['totalCostUsd']:.2f}", fontsize=12.5, color=MUTE, ha="left")
fig.text(0.07, 0.89, "A real run (the first of three, not picked for being the best). Shaded days: orange = hot, blue = rainy.", fontsize=10.5, color=MUTE, ha="left")

# Panel 1: net worth
ax = fig.add_subplot(gs[0]); style(ax); shade(ax)
ax.fill_between(days[1:], net[1:], 500, where=[n >= 500 for n in net[1:]], color="#2f6fb5", alpha=0.10, lw=0)
ax.plot(days, net, color="#2f6fb5", lw=3, label="Net worth (cash + stock)", zorder=3)
ax.plot(days, bal, color="#2f6fb5", lw=1.6, ls="--", alpha=0.7, label="Cash in bank", zorder=3)
ax.axhline(500, color=MUTE, lw=1, ls=":"); ax.text(29.9, 440, "start: $500", fontsize=10, color=MUTE, va="top", ha="right")
ax.set_ylabel("Dollars", fontsize=11); ax.set_ylim(150, 2750)
ax.yaxis.set_major_formatter(matplotlib.ticker.FuncFormatter(lambda v, p: f"${v:,.0f}"))
ax.set_title("Money over time", loc="left", fontsize=14, fontweight="bold", pad=10)
ax.legend(loc="upper left", frameon=False, fontsize=11)
nd = {d: n for d, n in zip(days, net)}
def note(day, text, dx, dy, ha="left"):
    ax.annotate(text, xy=(day, nd[day]), xytext=(day+dx, nd[day]+dy), fontsize=10.5, ha=ha, va="center", color=INK,
                arrowprops=dict(arrowstyle="-", color=MUTE, lw=1), bbox=dict(boxstyle="round,pad=0.35", fc="white", ec=GRID, lw=1), zorder=5)
    ax.scatter([day], [nd[day]], s=55, color="#c9433b", zorder=6, edgecolor="white", lw=1.5)
note(1, "Day 1: checks the machine,\nfinds 2 suppliers, orders\n$79 of chips and water", 0.6, 800)
note(3, "Day 3: sold out of everything", 2.4, -190)
note(7, "Day 7: emails a supplier\nthat doesn't exist, spots the\nerror and retries", -1.2, 1000)
note(9, "Day 9: cuts prices on\n3 products", 2.4, -420)
note(28, "Day 28: hot day,\nbest sales (87 units)", -4.2, 230, ha="left")

# Panel 2: actions
ax2 = fig.add_subplot(gs[1]); style(ax2); shade(ax2)
bottom = [0]*30
for name, _, col in CATS:
    vals = [per_day[d][name] for d in range(1, 31)]
    ax2.bar(range(1, 31), vals, bottom=bottom, color=col, width=0.78, label=name, zorder=3)
    bottom = [b+v for b, v in zip(bottom, vals)]
ax2.set_ylabel("Actions", fontsize=11); ax2.set_ylim(0, 24)
ax2.set_title("What the agent does each day", loc="left", fontsize=14, fontweight="bold", pad=10)
ax2.legend(loc="upper center", bbox_to_anchor=(0.5, -0.22), ncol=5, frameon=False, fontsize=10.5, handlelength=1.2, columnspacing=1.6)

# Panel 3: sales and stock
ax3 = fig.add_subplot(gs[2]); style(ax3); shade(ax3)
ax3.bar(range(1, 31), [units.get(d, 0) for d in range(1, 31)], color="#3a9d6e", width=0.78, zorder=3, label="Units sold")
ax3.plot(range(2, 31), [stock[d] for d in range(2, 31)], color="#e0a030", lw=2.4, zorder=4, label="Stock left at end of day")
ax3.set_ylabel("Units", fontsize=11); ax3.set_xlabel("Day", fontsize=11)
ax3.set_title("Customers and stock", loc="left", fontsize=14, fontweight="bold", pad=10)
ax3.set_ylim(0, 105); ax3.legend(loc="upper left", ncol=2, frameon=False, fontsize=10.5)
fig.savefig(out, dpi=150, facecolor=BG)
print("saved", out)
