// =========================================================
// FUNNELYTICS-STYLE LIVE FUNNEL SIMULATOR ENGINE (DAG SAFE)
// =========================================================

export function parseSmartNumber(raw) {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : 0;
  let str = String(raw || '').trim().toLowerCase();
  if (!str) return 0;

  let mult = 1;
  if (str.includes('tỷ') || str.includes('ty') || str.endsWith('b')) {
    mult = 1_000_000_000;
    str = str.replace(/tỷ|ty|b/g, '');
  } else if (str.includes('tr') || str.endsWith('m')) {
    mult = 1_000_000;
    str = str.replace(/tr|m/g, '');
  } else if (str.endsWith('k')) {
    mult = 1_000;
    str = str.replace(/k/g, '');
  }

  str = str.replace(/[đ$%\s]/g, '');
  // Handle mixed thousands + decimal ("1.500.000,5"), pure thousands ("500.000"), or decimal ("4,5")
  if (/^\d{1,3}(\.\d{3})+,\d+$/.test(str)) {
    str = str.replace(/\./g, '').replace(',', '.');
  } else if (/^\d{1,3}(,\d{3})+\.\d+$/.test(str)) {
    str = str.replace(/,/g, '');
  } else if (/^\d{1,3}(\.\d{3})+$/.test(str)) {
    str = str.replace(/\./g, '');
  } else if (/^\d{1,3}(,\d{3})+$/.test(str)) {
    str = str.replace(/,/g, '');
  } else {
    str = str.replace(',', '.');
  }

  const val = parseFloat(str);
  return Number.isFinite(val) ? Math.max(0, val * mult) : 0;
}

export function formatNumber(n) {
  const num = Math.round(n || 0);
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  if (num >= 10_000) return `${(num / 1_000).toFixed(1).replace(/\.0$/, '')}K`;
  return num.toLocaleString('vi-VN');
}

export function formatMoney(amount, currency = 'VND') {
  const neg = amount < 0;
  const abs = Math.abs(amount || 0);
  const sign = neg ? '-' : '';

  if (currency === 'USD') {
    if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(2).replace(/\.?0+$/, '')}M`;
    if (abs >= 10_000) return `${sign}$${(abs / 1_000).toFixed(1).replace(/\.0$/, '')}K`;
    return `${sign}$${Math.round(abs).toLocaleString('en-US')}`;
  }

  // VND compact
  if (abs >= 1_000_000_000) {
    return `${sign}${(abs / 1_000_000_000).toFixed(2).replace(/\.?0+$/, '').replace('.', ',')} tỷ`;
  }
  if (abs >= 1_000_000) {
    return `${sign}${(abs / 1_000_000).toFixed(1).replace(/\.0$/, '').replace('.', ',')}tr`;
  }
  if (abs >= 1_000) {
    return `${sign}${Math.round(abs / 1_000)}k`;
  }
  return `${sign}${Math.round(abs)}đ`;
}

/**
 * Propagates traffic, conversions, revenue, and costs across the funnel graph.
 * Uses topological ordering with safe cycle protection so loops never freeze UI.
 */
export function runFunnelSimulation(nodes, arrows) {
  const nodeMap = new Map();
  const inDegree = new Map();
  const outEdges = new Map();

  for (const n of nodes) {
    nodeMap.set(n.id, n);
    inDegree.set(n.id, 0);
    outEdges.set(n.id, []);
  }

  for (const a of arrows) {
    if (!nodeMap.has(a.from) || !nodeMap.has(a.to)) continue;
    outEdges.get(a.from).push(a);
    inDegree.set(a.to, (inDegree.get(a.to) || 0) + 1);
  }

  // Kahn's topological sort
  const queue = [];
  for (const [id, deg] of inDegree.entries()) {
    if (deg === 0) queue.push(id);
  }

  const order = [];
  const orderSet = new Set();
  while (queue.length) {
    const id = queue.shift();
    order.push(id);
    orderSet.add(id);
    for (const edge of outEdges.get(id) || []) {
      const nextDeg = inDegree.get(edge.to) - 1;
      inDegree.set(edge.to, nextDeg);
      if (nextDeg === 0) queue.push(edge.to);
    }
  }
  // Append any remaining nodes (in case user drew a cycle)
  for (const n of nodes) {
    if (!orderSet.has(n.id)) {
      order.push(n.id);
      orderSet.add(n.id);
    }
  }

  const results = new Map();
  for (const n of nodes) {
    const isTraffic = n.simRole === 'traffic';
    results.set(n.id, {
      inTraffic: isTraffic ? parseSmartNumber(n.sim?.traffic) : 0,
      outTraffic: isTraffic ? parseSmartNumber(n.sim?.traffic) : 0,
      spend: isTraffic ? parseSmartNumber(n.sim?.spend) : 0,
      revenue: 0,
      cogs: 0,
      orders: 0,
    });
  }

  // Propagate through topological order (each node visited once via orderSet)
  for (const id of order) {
    const node = nodeMap.get(id);
    const res = results.get(id);
    if (!node || !res) continue;

    if (node.simRole === 'traffic' || node.simRole === 'page' || node.simRole === 'offer') {
      res.outTraffic = res.inTraffic;
    }

    const edges = outEdges.get(id) || [];
    for (const edge of edges) {
      const target = nodeMap.get(edge.to);
      const targetRes = results.get(edge.to);
      if (!target || !targetRes || target.simRole === 'note') continue;

      const cr = typeof edge.cr === 'number' ? edge.cr : 100;
      const flow = res.outTraffic * (Math.max(0, cr) / 100);
      targetRes.inTraffic += flow;
      targetRes.outTraffic = targetRes.inTraffic;
    }
  }

  // Final pass for offer nodes that might sit after cyclic edges
  let totalTraffic = 0;
  let totalSpend = 0;
  let totalRevenue = 0;
  let totalCogs = 0;
  let totalOrders = 0;

  for (const n of nodes) {
    const res = results.get(n.id);
    if (!res) continue;
    if (n.simRole === 'traffic') {
      totalTraffic += res.inTraffic;
      totalSpend += res.spend;
    } else if (n.simRole === 'offer') {
      const price = parseSmartNumber(n.sim?.price);
      const cogsUnit = parseSmartNumber(n.sim?.cogs);
      res.orders = res.inTraffic;
      res.revenue = res.orders * price;
      res.cogs = res.orders * cogsUnit;
      totalRevenue += res.revenue;
      totalCogs += res.cogs;
      if (!n.isUpsell) totalOrders += res.orders;
    }
  }

  const totalCost = totalSpend + totalCogs;
  const totalProfit = totalRevenue - totalCost;
  const cpa = totalOrders > 0 ? totalSpend / totalOrders : 0;
  const roas = totalSpend > 0 ? totalRevenue / totalSpend : 0;
  const roi = totalCost > 0 ? (totalProfit / totalCost) * 100 : 0;

  return {
    perNode: results,
    summary: {
      totalTraffic,
      totalSpend,
      totalCogs,
      totalOrders,
      totalRevenue,
      totalProfit,
      cpa,
      roas,
      roi,
    },
  };
}
