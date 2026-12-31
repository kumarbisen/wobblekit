import { useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import {
  ActionButton,
  DataTable,
  SectionCard,
  StatCard,
  Tabs,
  ToolShell,
  exportCsv,
  useToast,
  type DataTableColumn,
} from '../../../../core';

type CalcTab = 'margin' | 'breakeven' | 'roas' | 'gst';

const fmt = (n: number, decimals = 2) =>
  Number.isFinite(n)
    ? n.toLocaleString('en-IN', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })
    : '—';

export default function MarginRoasCalcTool() {
  const { toast } = useToast();
  const [tab, setTab] = useState<CalcTab>('margin');

  // Margin / Markup state
  const [cost, setCost] = useState(480);
  const [pricingMode, setPricingMode] = useState<'margin' | 'markup'>('margin');
  const [targetPct, setTargetPct] = useState(35);
  const [shippingFee, setShippingFee] = useState(45);
  const [gatewayPct, setGatewayPct] = useState(2);
  const [gstPct, setGstPct] = useState(18);
  const [gstInclusive, setGstInclusive] = useState(false);

  // Break-even state
  const [fixedCost, setFixedCost] = useState(180000);
  const [varCost, setVarCost] = useState(320);
  const [sellPrice, setSellPrice] = useState(799);
  const [targetProfit, setTargetProfit] = useState(120000);

  // ROAS / CAC / LTV state
  const [adSpend, setAdSpend] = useState(75000);
  const [revenue, setRevenue] = useState(320000);
  const [cogsPct, setCogsPct] = useState(38);
  const [fulfillPct, setFulfillPct] = useState(10);
  const [orders, setOrders] = useState(240);
  const [repeatOrders, setRepeatOrders] = useState(2.2);

  // GST / Discount compare
  const [basePrice, setBasePrice] = useState(2500);
  const [discountPct, setDiscountPct] = useState(15);

  const loadDemo = () => {
    setCost(480);
    setTargetPct(38);
    setShippingFee(50);
    setGatewayPct(2);
    setGstPct(18);
    setFixedCost(200000);
    setVarCost(340);
    setSellPrice(899);
    setTargetProfit(150000);
    setAdSpend(90000);
    setRevenue(410000);
    setCogsPct(36);
    setFulfillPct(9);
    setOrders(310);
    setRepeatOrders(2.4);
    setBasePrice(4999);
    setDiscountPct(20);
    toast('Loaded realistic D2C benchmark numbers', { kind: 'success' });
  };

  // 1. Margin calculations
  const marginResult = useMemo(() => {
    const unitBaseCost = Math.max(0, cost) + Math.max(0, shippingFee);
    const feeRate = Math.max(0, Math.min(50, gatewayPct)) / 100;
    const taxRate = Math.max(0, gstPct) / 100;

    let netSellingExTax = 0;
    if (pricingMode === 'margin') {
      const m = Math.max(0, Math.min(95, targetPct)) / 100;
      const denom = Math.max(0.02, 1 - m - feeRate);
      netSellingExTax = unitBaseCost / denom;
    } else {
      const mk = Math.max(0, targetPct) / 100;
      netSellingExTax = unitBaseCost * (1 + mk);
    }

    const grossListPrice = gstInclusive ? netSellingExTax : netSellingExTax * (1 + taxRate);
    const exTax = gstInclusive ? netSellingExTax / (1 + taxRate) : netSellingExTax;
    const taxAmount = grossListPrice - exTax;
    const feeAmount = grossListPrice * feeRate;
    const profit = exTax - unitBaseCost - feeAmount;
    const actualMarginPct = exTax > 0 ? (profit / exTax) * 100 : 0;
    const actualMarkupPct = unitBaseCost > 0 ? (profit / unitBaseCost) * 100 : 0;

    const tiers = [0, 5, 10, 15, 20, 25, 30].map((d) => {
      const tExTax = exTax * (1 - d / 100);
      const tGross = tExTax * (1 + taxRate);
      const tFee = tGross * feeRate;
      const tProfit = tExTax - unitBaseCost - tFee;
      return {
        discount: `${d}%`,
        sellingExTax: fmt(tExTax),
        sellingIncTax: fmt(tGross),
        profit: fmt(tProfit),
        marginPct: `${tExTax > 0 ? ((tProfit / tExTax) * 100).toFixed(1) : '0.0'}%`,
      };
    });

    return { unitBaseCost, exTax, grossListPrice, taxAmount, feeAmount, profit, actualMarginPct, actualMarkupPct, tiers };
  }, [cost, pricingMode, targetPct, shippingFee, gatewayPct, gstPct, gstInclusive]);

  // 2. Break-even calculations
  const beResult = useMemo(() => {
    const cm = sellPrice - varCost;
    const cmRatio = sellPrice > 0 ? (cm / sellPrice) * 100 : 0;
    const beUnits = cm > 0 ? Math.ceil(fixedCost / cm) : Infinity;
    const beRevenue = Number.isFinite(beUnits) ? beUnits * sellPrice : Infinity;
    const targetUnits = cm > 0 ? Math.ceil((fixedCost + targetProfit) / cm) : Infinity;
    const maxUnits = Number.isFinite(beUnits) ? Math.max(20, Math.ceil(beUnits * 2)) : 100;
    const maxRev = maxUnits * Math.max(1, sellPrice);
    const maxCost = fixedCost + maxUnits * varCost;
    const maxY = Math.max(maxRev, maxCost, 1);

    return { cm, cmRatio, beUnits, beRevenue, targetUnits, maxUnits, maxY };
  }, [fixedCost, varCost, sellPrice, targetProfit]);

  // 3. ROAS calculations
  const roasResult = useMemo(() => {
    const grossRoas = adSpend > 0 ? revenue / adSpend : 0;
    const cogs = revenue * (cogsPct / 100);
    const fulfill = revenue * (fulfillPct / 100);
    const contribMargin = revenue - cogs - fulfill;
    const contribPct = revenue > 0 ? contribMargin / revenue : 0;
    const netProfit = contribMargin - adSpend;
    const netRoas = adSpend > 0 ? contribMargin / adSpend : 0;
    const breakEvenRoas = contribPct > 0 ? 1 / contribPct : 0;
    const merPct = revenue > 0 ? (adSpend / revenue) * 100 : 0;
    const aov = orders > 0 ? revenue / orders : 0;
    const cac = orders > 0 ? adSpend / orders : 0;
    const ltv = aov * contribPct * Math.max(1, repeatOrders);
    const ltvCac = cac > 0 ? ltv / cac : 0;
    return { grossRoas, cogs, fulfill, contribMargin, contribPct, netProfit, netRoas, breakEvenRoas, merPct, aov, cac, ltv, ltvCac };
  }, [adSpend, revenue, cogsPct, fulfillPct, orders, repeatOrders]);

  // 4. GST comparison rows
  const gstRows = useMemo(() => {
    const discounted = basePrice * (1 - discountPct / 100);
    return [0, 5, 12, 18, 28].map((rate) => {
      const tax = discounted * (rate / 100);
      return {
        rate: `${rate}%`,
        original: fmt(basePrice),
        afterDiscount: fmt(discounted),
        cgst: fmt(tax / 2),
        sgst: fmt(tax / 2),
        igst: fmt(tax),
        finalBuyerPrice: fmt(discounted + tax),
      };
    });
  }, [basePrice, discountPct]);

  const inputCls =
    'w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-1.5 text-sm tabular-nums text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:outline-none';
  const labelCls = 'block text-xs font-medium text-[var(--text-secondary)] mb-1';

  const tierCols: DataTableColumn<Record<string, unknown>>[] = [
    { key: 'discount', label: 'Tier Discount' },
    { key: 'sellingExTax', label: 'Ex-Tax Price', align: 'right' },
    { key: 'sellingIncTax', label: 'Inc-Tax Price', align: 'right' },
    { key: 'profit', label: 'Net Profit / Unit', align: 'right' },
    { key: 'marginPct', label: 'Actual Margin', align: 'right' },
  ];

  const gstCols: DataTableColumn<Record<string, unknown>>[] = [
    { key: 'rate', label: 'GST Rate' },
    { key: 'original', label: 'MRP / List', align: 'right' },
    { key: 'afterDiscount', label: 'Taxable', align: 'right' },
    { key: 'cgst', label: 'CGST', align: 'right' },
    { key: 'sgst', label: 'SGST', align: 'right' },
    { key: 'igst', label: 'IGST', align: 'right' },
    { key: 'finalBuyerPrice', label: 'Total Payable', align: 'right' },
  ];

  // SVG Break-even coordinates
  const chartW = 540;
  const chartH = 220;
  const pad = { l: 56, r: 18, t: 18, b: 30 };
  const plotW = chartW - pad.l - pad.r;
  const plotH = chartH - pad.t - pad.b;
  const xPos = (u: number) => pad.l + (u / beResult.maxUnits) * plotW;
  const yPos = (val: number) => pad.t + plotH - (val / beResult.maxY) * plotH;

  return (
    <ToolShell
      title="Profit Margin, Break-Even & ROAS Calculator"
      description="Model unit pricing (margin vs markup), break-even volume with live chart, marketing ROAS / CAC / LTV economics, and GST discount splits — 100% private in browser RAM."
      badge="Tool #60"
      worksOfflineInstant
      onLoadSample={loadDemo}
      sampleLabel="Load D2C Demo"
    >
      <div className="space-y-5">
        <Tabs
          tabs={[
            { id: 'margin', label: 'Margin & Markup' },
            { id: 'breakeven', label: 'Break-Even Chart' },
            { id: 'roas', label: 'ROAS / CAC / LTV' },
            { id: 'gst', label: 'Discount & GST Split' },
          ]}
          active={tab}
          onChange={setTab}
        />

        {tab === 'margin' && (
          <div className="space-y-5">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <StatCard label="Recommended List" value={`₹${fmt(marginResult.grossListPrice)}`} hint={gstInclusive ? 'Tax inclusive' : `Includes ${gstPct}% GST`} />
              <StatCard label="Net Profit / Unit" value={`₹${fmt(marginResult.profit)}`} hint={`Fee ₹${fmt(marginResult.feeAmount)}`} />
              <StatCard label="True Margin" value={`${marginResult.actualMarginPct.toFixed(1)}%`} hint="Profit / ex-tax revenue" />
              <StatCard label="True Markup" value={`${marginResult.actualMarkupPct.toFixed(1)}%`} hint="Profit / unit cost" />
            </div>

            <SectionCard title="Pricing Inputs">
              <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
                <div>
                  <label className={labelCls}>Product Cost</label>
                  <input type="number" value={cost} onChange={(e) => setCost(Number(e.target.value))} className={inputCls} />
                </div>
                <div>
                  <label className={labelCls}>Ship / Pack Cost</label>
                  <input type="number" value={shippingFee} onChange={(e) => setShippingFee(Number(e.target.value))} className={inputCls} />
                </div>
                <div>
                  <label className={labelCls}>Solve By</label>
                  <select value={pricingMode} onChange={(e) => setPricingMode(e.target.value as 'margin' | 'markup')} className={inputCls}>
                    <option value="margin">Margin %</option>
                    <option value="markup">Markup %</option>
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Target %</label>
                  <input type="number" value={targetPct} onChange={(e) => setTargetPct(Number(e.target.value))} className={inputCls} />
                </div>
                <div>
                  <label className={labelCls}>Gateway Fee %</label>
                  <input type="number" step={0.1} value={gatewayPct} onChange={(e) => setGatewayPct(Number(e.target.value))} className={inputCls} />
                </div>
                <div>
                  <label className={labelCls}>GST / Tax %</label>
                  <input type="number" value={gstPct} onChange={(e) => setGstPct(Number(e.target.value))} className={inputCls} />
                </div>
              </div>
              <label className="mt-3 flex cursor-pointer items-center gap-2 text-xs text-[var(--text-secondary)]">
                <input type="checkbox" checked={gstInclusive} onChange={(e) => setGstInclusive(e.target.checked)} className="h-4 w-4 accent-[var(--accent)]" />
                Treat calculated price as GST-inclusive
              </label>
            </SectionCard>

            <SectionCard
              title="Bulk Discount Margin Tiers"
              actions={
                <ActionButton size="sm" variant="secondary" onClick={() => exportCsv(marginResult.tiers, 'margin-tiers.csv')} icon={<Download className="h-3.5 w-3.5" />}>
                  Export CSV
                </ActionButton>
              }
            >
              <DataTable columns={tierCols} rows={marginResult.tiers} />
            </SectionCard>
          </div>
        )}

        {tab === 'breakeven' && (
          <div className="space-y-5">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <StatCard label="Break-Even Units" value={Number.isFinite(beResult.beUnits) ? beResult.beUnits.toLocaleString() : 'Never'} hint="Zero profit/loss point" />
              <StatCard label="Break-Even Revenue" value={Number.isFinite(beResult.beRevenue) ? `₹${fmt(beResult.beRevenue, 0)}` : '—'} />
              <StatCard label="Contribution / Unit" value={`₹${fmt(beResult.cm)}`} hint={`${beResult.cmRatio.toFixed(1)}% CM ratio`} />
              <StatCard label="Units for Target Profit" value={Number.isFinite(beResult.targetUnits) ? beResult.targetUnits.toLocaleString() : '—'} hint={`Target ₹${fmt(targetProfit, 0)}`} />
            </div>

            <div className="grid gap-5 lg:grid-cols-[320px_1fr]">
              <SectionCard title="Parameters">
                <div className="space-y-3">
                  <div>
                    <label className={labelCls}>Fixed Monthly Cost</label>
                    <input type="number" value={fixedCost} onChange={(e) => setFixedCost(Number(e.target.value))} className={inputCls} />
                  </div>
                  <div>
                    <label className={labelCls}>Variable Cost / Unit</label>
                    <input type="number" value={varCost} onChange={(e) => setVarCost(Number(e.target.value))} className={inputCls} />
                  </div>
                  <div>
                    <label className={labelCls}>Selling Price / Unit</label>
                    <input type="number" value={sellPrice} onChange={(e) => setSellPrice(Number(e.target.value))} className={inputCls} />
                  </div>
                  <div>
                    <label className={labelCls}>Target Profit Goal</label>
                    <input type="number" value={targetProfit} onChange={(e) => setTargetProfit(Number(e.target.value))} className={inputCls} />
                  </div>
                </div>
              </SectionCard>

              <SectionCard title="Break-Even Visualization" subtitle="Solid = Revenue • Dashed = Total Cost • Dotted = Fixed Cost">
                <svg viewBox={`0 0 ${chartW} ${chartH}`} className="w-full text-[var(--text-primary)]">
                  {[0, 0.25, 0.5, 0.75, 1].map((t) => {
                    const yy = pad.t + plotH * (1 - t);
                    return (
                      <g key={t}>
                        <line x1={pad.l} y1={yy} x2={chartW - pad.r} y2={yy} stroke="var(--border-subtle)" strokeWidth="1" />
                        <text x={pad.l - 6} y={yy + 4} textAnchor="end" fontSize="10" fill="var(--text-muted)">
                          {Math.round((beResult.maxY * t) / 1000)}k
                        </text>
                      </g>
                    );
                  })}
                  {/* Fixed cost */}
                  <line
                    x1={xPos(0)} y1={yPos(fixedCost)}
                    x2={xPos(beResult.maxUnits)} y2={yPos(fixedCost)}
                    stroke="var(--text-muted)" strokeWidth="1.5" strokeDasharray="3 4"
                  />
                  {/* Total cost */}
                  <line
                    x1={xPos(0)} y1={yPos(fixedCost)}
                    x2={xPos(beResult.maxUnits)} y2={yPos(fixedCost + beResult.maxUnits * varCost)}
                    stroke="var(--text-secondary)" strokeWidth="2" strokeDasharray="6 4"
                  />
                  {/* Revenue */}
                  <line
                    x1={xPos(0)} y1={yPos(0)}
                    x2={xPos(beResult.maxUnits)} y2={yPos(beResult.maxUnits * sellPrice)}
                    stroke="var(--text-primary)" strokeWidth="2.5"
                  />
                  {Number.isFinite(beResult.beUnits) && beResult.beUnits <= beResult.maxUnits && (
                    <g>
                      <circle cx={xPos(beResult.beUnits)} cy={yPos(beResult.beRevenue)} r="5" fill="var(--text-primary)" stroke="var(--bg-surface)" strokeWidth="2" />
                      <text x={xPos(beResult.beUnits) + 8} y={yPos(beResult.beRevenue) - 8} fontSize="11" fontWeight="600" fill="var(--text-primary)">
                        BE: {beResult.beUnits} units
                      </text>
                    </g>
                  )}
                  <text x={chartW / 2} y={chartH - 6} textAnchor="middle" fontSize="10" fill="var(--text-muted)">
                    Units Sold (0 → {beResult.maxUnits})
                  </text>
                </svg>
              </SectionCard>
            </div>
          </div>
        )}

        {tab === 'roas' && (
          <div className="space-y-5">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <StatCard label="Gross ROAS" value={`${roasResult.grossRoas.toFixed(2)}×`} hint={`Break-even: ${roasResult.breakEvenRoas.toFixed(2)}×`} />
              <StatCard label="Net Contribution Profit" value={`₹${fmt(roasResult.netProfit, 0)}`} hint={`MER ${roasResult.merPct.toFixed(1)}%`} />
              <StatCard label="CAC / AOV" value={`₹${fmt(roasResult.cac, 0)}`} hint={`AOV ₹${fmt(roasResult.aov, 0)}`} />
              <StatCard label="Est. LTV : CAC" value={`${roasResult.ltvCac.toFixed(2)}×`} hint={`LTV ₹${fmt(roasResult.ltv, 0)}`} />
            </div>

            <div className="grid gap-5 lg:grid-cols-[360px_1fr]">
              <SectionCard title="Campaign Inputs">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className={labelCls}>Ad Spend</label>
                    <input type="number" value={adSpend} onChange={(e) => setAdSpend(Number(e.target.value))} className={inputCls} />
                  </div>
                  <div>
                    <label className={labelCls}>Attributed Revenue</label>
                    <input type="number" value={revenue} onChange={(e) => setRevenue(Number(e.target.value))} className={inputCls} />
                  </div>
                  <div>
                    <label className={labelCls}>COGS %</label>
                    <input type="number" value={cogsPct} onChange={(e) => setCogsPct(Number(e.target.value))} className={inputCls} />
                  </div>
                  <div>
                    <label className={labelCls}>Fulfillment / Fee %</label>
                    <input type="number" value={fulfillPct} onChange={(e) => setFulfillPct(Number(e.target.value))} className={inputCls} />
                  </div>
                  <div>
                    <label className={labelCls}>Orders</label>
                    <input type="number" value={orders} onChange={(e) => setOrders(Number(e.target.value))} className={inputCls} />
                  </div>
                  <div>
                    <label className={labelCls}>Avg Orders / Buyer</label>
                    <input type="number" step={0.1} value={repeatOrders} onChange={(e) => setRepeatOrders(Number(e.target.value))} className={inputCls} />
                  </div>
                </div>
              </SectionCard>

              <SectionCard title="Revenue Waterfall Breakdown">
                <div className="space-y-3">
                  {[
                    ['Attributed Revenue', revenue, 100],
                    ['COGS', roasResult.cogs, revenue > 0 ? (roasResult.cogs / revenue) * 100 : 0],
                    ['Fulfillment & Fees', roasResult.fulfill, revenue > 0 ? (roasResult.fulfill / revenue) * 100 : 0],
                    ['Ad Spend', adSpend, revenue > 0 ? (adSpend / revenue) * 100 : 0],
                    ['Net Profit After Ads', roasResult.netProfit, revenue > 0 ? Math.max(0, (roasResult.netProfit / revenue) * 100) : 0],
                  ].map(([lbl, val, pct]) => (
                    <div key={String(lbl)} className="space-y-1">
                      <div className="flex justify-between text-xs">
                        <span className="font-medium text-[var(--text-primary)]">{lbl}</span>
                        <span className="tabular-nums text-[var(--text-secondary)]">₹{fmt(Number(val), 0)} ({Number(pct).toFixed(1)}%)</span>
                      </div>
                      <div className="h-2.5 w-full overflow-hidden rounded-full bg-[var(--bg-elevated)]">
                        <div
                          className="h-full rounded-full bg-[var(--text-primary)] transition-all"
                          style={{ width: `${Math.max(0, Math.min(100, Number(pct)))}%`, opacity: lbl === 'Net Profit After Ads' ? 1 : 0.6 }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </SectionCard>
            </div>
          </div>
        )}

        {tab === 'gst' && (
          <div className="space-y-5">
            <SectionCard title="Discount & GST Slab Comparison">
              <div className="grid max-w-lg grid-cols-2 gap-3">
                <div>
                  <label className={labelCls}>Base Price (Ex-Tax)</label>
                  <input type="number" value={basePrice} onChange={(e) => setBasePrice(Number(e.target.value))} className={inputCls} />
                </div>
                <div>
                  <label className={labelCls}>Discount %</label>
                  <input type="number" min={0} max={99} value={discountPct} onChange={(e) => setDiscountPct(Number(e.target.value))} className={inputCls} />
                </div>
              </div>
            </SectionCard>

            <SectionCard
              title="GST Slab Breakdown"
              actions={
                <ActionButton size="sm" variant="secondary" onClick={() => exportCsv(gstRows, 'gst-comparison.csv')} icon={<Download className="h-3.5 w-3.5" />}>
                  Export CSV
                </ActionButton>
              }
            >
              <DataTable columns={gstCols} rows={gstRows} />
            </SectionCard>
          </div>
        )}
      </div>
    </ToolShell>
  );
}
