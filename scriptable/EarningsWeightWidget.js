// Scriptable Widget: 投資先決算発表日 (Gmail連携) ＋ 体重推移のみ
// 使い方: Scriptableアプリに新規作成して貼り付け → ホーム画面に中サイズウィジェット配置
const API_URL = "https://health-dashboard-dusky-xi.vercel.app/api/widget?key=0a0b42d75ffabbd9acd1e5fa2fe80df0&mode=earnings_weight";

async function run() {
  const w = new ListWidget();
  w.backgroundColor = new Color("#241f1a");
  w.setPadding(12, 14, 12, 14);
  w.url = "https://money-dashboard-iota-three.vercel.app/companies";

  let data = null;
  try {
    const req = new Request(API_URL);
    req.timeoutInterval = 10;
    data = await req.loadJSON();
  } catch (e) {
    const err = w.addText("⚠️ 取得エラー");
    err.textColor = new Color("#f87171");
    err.font = Font.boldSystemFont(13);
    Script.setWidget(w);
    Script.complete();
    return;
  }

  const root = w.addStack();
  root.layoutHorizontally();
  root.spacing = 12;

  // 左：体重推移（最新値＋ミニ折れ線）
  const left = root.addStack();
  left.layoutVertically();
  left.size = new Size(145, 0);

  const wTitle = left.addText("⚖️ 体重推移");
  wTitle.textColor = new Color("#d9a84e");
  wTitle.font = Font.boldSystemFont(11);
  left.addSpacer(4);

  const weights = (data.weight || []).filter((x) => Number(x.weight) > 0);
  if (weights.length > 0) {
    const latest = weights[weights.length - 1];
    const first = weights[0];
    const diff = (Number(latest.weight) - Number(first.weight)).toFixed(1);
    const val = left.addText(`${Number(latest.weight).toFixed(1)} kg`);
    val.textColor = new Color("#f5ede0");
    val.font = Font.boldSystemFont(22);

    const sub = left.addText(`${Number(diff) >= 0 ? "+" : ""}${diff}kg (${weights.length}回)`);
    sub.textColor = Number(diff) <= 0 ? new Color("#4ade80") : new Color("#fbbf24");
    sub.font = Font.mediumSystemFont(10);
    left.addSpacer(6);

    // Draw clean sparkline
    const ctx = new DrawContext();
    ctx.size = new Size(135, 48);
    ctx.opaque = false;
    ctx.respectScreenScale = true;
    const vals = weights.map((x) => Number(x.weight));
    const minV = Math.min(...vals) - 0.3;
    const maxV = Math.max(...vals) + 0.3;
    const path = new Path();
    vals.forEach((v, i) => {
      const x = (i / Math.max(1, vals.length - 1)) * 128 + 3;
      const y = 44 - ((v - minV) / Math.max(0.1, maxV - minV)) * 38;
      if (i === 0) path.move(new Point(x, y));
      else path.addLine(new Point(x, y));
    });
    ctx.addPath(path);
    ctx.setStrokeColor(new Color("#6aaec0"));
    ctx.setLineWidth(2.4);
    ctx.strokePath();
    const img = left.addImage(ctx.getImage());
    img.imageSize = new Size(135, 48);
  } else {
    const empty = left.addText("データなし");
    empty.textColor = new Color("#b8aa98");
    empty.font = Font.systemFont(12);
  }

  // 右：投資先 決算発表日（Gmail通知）
  const right = root.addStack();
  right.layoutVertically();

  const eTitle = right.addText("🏢 決算発表予定");
  eTitle.textColor = new Color("#d9a84e");
  eTitle.font = Font.boldSystemFont(11);
  right.addSpacer(6);

  const earnings = data.earnings || [];
  if (earnings.length === 0) {
    const none = right.addText("直近の決算予定なし");
    none.textColor = new Color("#b8aa98");
    none.font = Font.systemFont(11);
  } else {
    for (const item of earnings.slice(0, 4)) {
      const row = right.addStack();
      row.layoutHorizontally();
      row.spacing = 5;
      const dTxt = row.addText(item.date.slice(5));
      dTxt.textColor = new Color("#fbbf24");
      dTxt.font = Font.boldMonospacedSystemFont(11);
      const lTxt = row.addText(item.label);
      lTxt.textColor = new Color("#f5ede0");
      lTxt.font = Font.mediumSystemFont(11);
      lTxt.lineLimit = 1;
      right.addSpacer(4);
    }
  }

  if (config.runsInWidget) {
    Script.setWidget(w);
  } else {
    w.presentMedium();
  }
  Script.complete();
}

await run();
