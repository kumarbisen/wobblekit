export type DxfEntity =
  | { type: 'LINE'; layer: string; x1: number; y1: number; x2: number; y2: number }
  | { type: 'LWPOLYLINE' | 'POLYLINE'; layer: string; points: [number, number][]; closed: boolean }
  | { type: 'CIRCLE'; layer: string; cx: number; cy: number; r: number }
  | { type: 'ARC'; layer: string; cx: number; cy: number; r: number; startAngle: number; endAngle: number }
  | { type: 'POINT'; layer: string; x: number; y: number }
  | { type: 'TEXT'; layer: string; x: number; y: number; height: number; text: string };

export interface DxfDrawing {
  entities: DxfEntity[];
  layers: string[];
  bounds: { minX: number; minY: number; maxX: number; maxY: number; width: number; height: number };
  countsByType: Record<string, number>;
}

function cleanMtext(raw: string): string {
  return raw
    .replace(/\\P/gi, ' ')
    .replace(/\\[A-Za-z][^;]*;/g, '')
    .replace(/[{}]/g, '')
    .trim();
}

/**
 * Pure-TS ASCII DXF parser for common 2D CAD entities inside ENTITIES section.
 */
export function parseDxfAscii(dxfText: string): DxfDrawing {
  const rawLines = dxfText.split(/\r?\n/);
  const pairs: [number, string][] = [];
  for (let i = 0; i + 1 < rawLines.length; i += 2) {
    const code = parseInt(rawLines[i].trim(), 10);
    if (Number.isFinite(code)) {
      pairs.push([code, rawLines[i + 1].trim()]);
    }
  }

  let inEntities = false;
  const entities: DxfEntity[] = [];

  let i = 0;
  while (i < pairs.length) {
    const [code, val] = pairs[i];
    if (code === 2 && val.toUpperCase() === 'ENTITIES') {
      inEntities = true;
      i++;
      continue;
    }
    if (inEntities && code === 0 && val.toUpperCase() === 'ENDSEC') {
      break;
    }
    if (!inEntities || code !== 0) {
      i++;
      continue;
    }

    const entityType = val.toUpperCase();
    i++;

    const fields: [number, string][] = [];
    while (i < pairs.length && pairs[i][0] !== 0) {
      fields.push(pairs[i]);
      i++;
    }

    const getNum = (c: number, fallback = 0) => {
      const f = fields.find((p) => p[0] === c);
      const n = f ? parseFloat(f[1]) : NaN;
      return Number.isFinite(n) ? n : fallback;
    };
    const getStr = (c: number, fallback = '') => fields.find((p) => p[0] === c)?.[1] ?? fallback;
    const layer = getStr(8, '0') || '0';

    if (entityType === 'LINE') {
      entities.push({
        type: 'LINE',
        layer,
        x1: getNum(10),
        y1: getNum(20),
        x2: getNum(11),
        y2: getNum(21),
      });
    } else if (entityType === 'LWPOLYLINE') {
      const pts: [number, number][] = [];
      let curX: number | null = null;
      const flags = getNum(70, 0);
      for (const [fc, fv] of fields) {
        if (fc === 10) curX = parseFloat(fv);
        else if (fc === 20 && curX !== null) {
          pts.push([curX, parseFloat(fv)]);
          curX = null;
        }
      }
      if (pts.length > 0) {
        entities.push({
          type: 'LWPOLYLINE',
          layer,
          points: pts,
          closed: (flags & 1) === 1,
        });
      }
    } else if (entityType === 'POLYLINE') {
      const flags = getNum(70, 0);
      const pts: [number, number][] = [];
      while (i < pairs.length) {
        if (pairs[i][0] === 0 && pairs[i][1].toUpperCase() === 'VERTEX') {
          i++;
          let vx = 0, vy = 0;
          while (i < pairs.length && pairs[i][0] !== 0) {
            if (pairs[i][0] === 10) vx = parseFloat(pairs[i][1]) || 0;
            if (pairs[i][0] === 20) vy = parseFloat(pairs[i][1]) || 0;
            i++;
          }
          pts.push([vx, vy]);
        } else if (pairs[i][0] === 0 && pairs[i][1].toUpperCase() === 'SEQEND') {
          i++;
          while (i < pairs.length && pairs[i][0] !== 0) i++;
          break;
        } else {
          break;
        }
      }
      if (pts.length > 0) {
        entities.push({
          type: 'POLYLINE',
          layer,
          points: pts,
          closed: (flags & 1) === 1,
        });
      }
    } else if (entityType === 'CIRCLE') {
      entities.push({
        type: 'CIRCLE',
        layer,
        cx: getNum(10),
        cy: getNum(20),
        r: Math.abs(getNum(40)),
      });
    } else if (entityType === 'ARC') {
      entities.push({
        type: 'ARC',
        layer,
        cx: getNum(10),
        cy: getNum(20),
        r: Math.abs(getNum(40)),
        startAngle: getNum(50, 0),
        endAngle: getNum(51, 90),
      });
    } else if (entityType === 'POINT') {
      entities.push({
        type: 'POINT',
        layer,
        x: getNum(10),
        y: getNum(20),
      });
    } else if (entityType === 'TEXT' || entityType === 'MTEXT') {
      const rawText = fields
        .filter((p) => p[0] === 1 || p[0] === 3)
        .map((p) => p[1])
        .join('');
      const text = entityType === 'MTEXT' ? cleanMtext(rawText) : rawText;
      if (text) {
        entities.push({
          type: 'TEXT',
          layer,
          x: getNum(10),
          y: getNum(20),
          height: Math.max(0.1, getNum(40, 2)),
          text,
        });
      }
    }
  }

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const expand = (x: number, y: number) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  };

  const layerSet = new Set<string>();
  const countsByType: Record<string, number> = {};

  for (const e of entities) {
    layerSet.add(e.layer);
    countsByType[e.type] = (countsByType[e.type] ?? 0) + 1;
    if (e.type === 'LINE') {
      expand(e.x1, e.y1);
      expand(e.x2, e.y2);
    } else if (e.type === 'LWPOLYLINE' || e.type === 'POLYLINE') {
      for (const [px, py] of e.points) expand(px, py);
    } else if (e.type === 'CIRCLE' || e.type === 'ARC') {
      expand(e.cx - e.r, e.cy - e.r);
      expand(e.cx + e.r, e.cy + e.r);
    } else if (e.type === 'POINT' || e.type === 'TEXT') {
      expand(e.x, e.y);
    }
  }

  if (!Number.isFinite(minX)) {
    minX = 0; minY = 0; maxX = 100; maxY = 100;
  }

  return {
    entities,
    layers: Array.from(layerSet).sort(),
    bounds: {
      minX,
      minY,
      maxX,
      maxY,
      width: Math.round((maxX - minX) * 100) / 100,
      height: Math.round((maxY - minY) * 100) / 100,
    },
    countsByType,
  };
}

export function dxfToSvg(drawing: DxfDrawing, hiddenLayers: Set<string>): string {
  const pad = Math.max(drawing.bounds.width, drawing.bounds.height) * 0.06 || 10;
  const minX = drawing.bounds.minX - pad;
  const maxY = drawing.bounds.maxY + pad;
  const vbW = drawing.bounds.width + pad * 2 || 100;
  const vbH = drawing.bounds.height + pad * 2 || 100;
  const sw = Math.max(0.15, Math.max(vbW, vbH) / 600);
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  const lines: string[] = [];
  for (const e of drawing.entities) {
    if (hiddenLayers.has(e.layer)) continue;
    const fy = (y: number) => maxY - y;
    if (e.type === 'LINE') {
      lines.push(`<line x1="${e.x1}" y1="${fy(e.y1)}" x2="${e.x2}" y2="${fy(e.y2)}" stroke="#0a0a0a" stroke-width="${sw}" />`);
    } else if (e.type === 'LWPOLYLINE' || e.type === 'POLYLINE') {
      const pts = e.points.map(([x, y]) => `${x},${fy(y)}`).join(' ');
      lines.push(
        e.closed
          ? `<polygon points="${pts}" fill="none" stroke="#0a0a0a" stroke-width="${sw}" />`
          : `<polyline points="${pts}" fill="none" stroke="#0a0a0a" stroke-width="${sw}" />`
      );
    } else if (e.type === 'CIRCLE') {
      lines.push(`<circle cx="${e.cx}" cy="${fy(e.cy)}" r="${e.r}" fill="none" stroke="#0a0a0a" stroke-width="${sw}" />`);
    } else if (e.type === 'ARC') {
      const a1 = (e.startAngle * Math.PI) / 180;
      const a2 = (e.endAngle * Math.PI) / 180;
      const x1 = e.cx + e.r * Math.cos(a1);
      const y1 = fy(e.cy + e.r * Math.sin(a1));
      const x2 = e.cx + e.r * Math.cos(a2);
      const y2 = fy(e.cy + e.r * Math.sin(a2));
      const sweepDeg = ((e.endAngle - e.startAngle) % 360 + 360) % 360;
      const largeArc = sweepDeg > 180 ? 1 : 0;
      lines.push(
        `<path d="M ${x1} ${y1} A ${e.r} ${e.r} 0 ${largeArc} 0 ${x2} ${y2}" fill="none" stroke="#525252" stroke-width="${sw}" />`
      );
    } else if (e.type === 'TEXT') {
      lines.push(
        `<text x="${e.x}" y="${fy(e.y)}" font-family="sans-serif" font-size="${e.height}" fill="#0a0a0a">${esc(e.text)}</text>`
      );
    }
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${minX} 0 ${vbW} ${vbH}" width="1200" height="800">\n  <rect x="${minX}" y="0" width="${vbW}" height="${vbH}" fill="#ffffff"/>\n  ${lines.join('\n  ')}\n</svg>\n`;
}

/** Realistic architectural studio floorplan DXF sample generated offline. */
export function generateDemoFloorplanDxf(): string {
  const segs: string[] = [];
  const line = (layer: string, x1: number, y1: number, x2: number, y2: number) => {
    segs.push(`0\nLINE\n8\n${layer}\n10\n${x1}\n20\n${y1}\n11\n${x2}\n21\n${y2}`);
  };
  const rect = (layer: string, x: number, y: number, w: number, h: number) => {
    segs.push(
      `0\nLWPOLYLINE\n8\n${layer}\n90\n4\n70\n1\n10\n${x}\n20\n${y}\n10\n${x + w}\n20\n${y}\n10\n${x + w}\n20\n${y + h}\n10\n${x}\n20\n${y + h}`
    );
  };
  const circle = (layer: string, cx: number, cy: number, r: number) => {
    segs.push(`0\nCIRCLE\n8\n${layer}\n10\n${cx}\n20\n${cy}\n40\n${r}`);
  };
  const arc = (layer: string, cx: number, cy: number, r: number, a1: number, a2: number) => {
    segs.push(`0\nARC\n8\n${layer}\n10\n${cx}\n20\n${cy}\n40\n${r}\n50\n${a1}\n51\n${a2}`);
  };
  const text = (layer: string, x: number, y: number, h: number, str: string) => {
    segs.push(`0\nTEXT\n8\n${layer}\n10\n${x}\n20\n${y}\n40\n${h}\n1\n${str}`);
  };

  // Exterior shell (12m x 8m scaled to 1200 x 800)
  rect('WALLS', 0, 0, 1200, 800);
  rect('WALLS', 20, 20, 1160, 760);

  // Interior room dividers
  line('WALLS', 680, 20, 680, 780);
  line('WALLS', 20, 420, 420, 420);
  line('WALLS', 680, 400, 1180, 400);

  // Doors (leaf + swing arc)
  line('DOORS', 420, 420, 420, 510);
  arc('DOORS', 420, 420, 90, 0, 90);
  line('DOORS', 680, 180, 770, 180);
  arc('DOORS', 680, 180, 90, 0, 90);
  line('DOORS', 680, 520, 770, 520);
  arc('DOORS', 680, 520, 90, 0, 90);

  // Main entrance door
  line('DOORS', 250, 0, 250, 95);
  arc('DOORS', 250, 0, 95, 0, 90);

  // Furniture / Fixtures
  rect('FURNITURE', 100, 520, 280, 140); // Work table
  circle('FURNITURE', 160, 695, 24);
  circle('FURNITURE', 240, 695, 24);
  circle('FURNITURE', 320, 695, 24);
  circle('FURNITURE', 930, 590, 78); // Round meeting table
  rect('FURNITURE', 800, 120, 260, 150); // Server/Lab bench
  rect('FURNITURE', 110, 150, 240, 110); // Sofa

  // Dimension ticks
  line('DIMENSIONS', 0, -60, 1200, -60);
  line('DIMENSIONS', 0, -35, 0, -85);
  line('DIMENSIONS', 1200, -35, 1200, -85);
  text('DIMENSIONS', 540, -100, 26, '12.00 m');

  line('DIMENSIONS', 1260, 0, 1260, 800);
  line('DIMENSIONS', 1235, 0, 1285, 0);
  line('DIMENSIONS', 1235, 800, 1285, 800);
  text('DIMENSIONS', 1295, 390, 26, '8.00 m');

  // Room labels
  text('LABELS', 180, 320, 30, 'STUDIO LOUNGE');
  text('LABELS', 180, 710, 28, 'DESIGN DESK');
  text('LABELS', 800, 310, 28, 'LAB / HARDWARE');
  text('LABELS', 820, 705, 28, 'MEETING ROOM');

  return `0\nSECTION\n2\nHEADER\n9\n$ACADVER\n1\nAC1015\n0\nENDSEC\n0\nSECTION\n2\nENTITIES\n${segs.join('\n')}\n0\nENDSEC\n0\nEOF\n`;
}
