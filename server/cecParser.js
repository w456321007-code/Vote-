/**
 * Ultra-fast, column-header-aware parser for Taiwan Central Election Commission (CEC)
 * 2026 live tally HTML fragments:
 *   - TC (候選人得票數): city & district candidate vote tables
 *   - SC (選舉概況): eligible voters, total/valid/invalid ballots, turnout %
 */

const PARTY_SHORT = {
  '民主進步黨': '民進黨',
  '中國國民黨': '國民黨',
  '台灣民眾黨': '民眾黨',
  '無黨籍及未經政黨推薦': '無黨籍',
  '台灣麻將最大黨': '麻將最大黨',
  '臺灣SoR無法黨': 'SoR無法黨',
  '三勢團結促進聯盟': '三勢聯盟',
  '司法正義黨': '司法正義黨',
  '司法改革黨': '司法改革黨',
  '台聯黨': '台聯黨',
  '台灣工黨': '台灣工黨',
};

function stripTags(str) {
  return str
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseIntSafe(str) {
  if (!str) return 0;
  const cleaned = str.replace(/[^0-9-]/g, '');
  const n = Number.parseInt(cleaned, 10);
  return Number.isFinite(n) ? n : 0;
}

function parseFloatSafe(str) {
  if (!str) return 0;
  const cleaned = str.replace(/[^0-9.-]/g, '');
  const n = Number.parseFloat(cleaned);
  return Number.isFinite(n) ? n : 0;
}

export function normalizeParty(partyFull) {
  const clean = (partyFull || '').trim();
  if (!clean) return { party: '無黨籍', partyFull: '無黨籍及未經政黨推薦' };
  const short = PARTY_SHORT[clean] || clean;
  return { party: short, partyFull: clean };
}

/**
 * Parse CEC TC HTML fragment (候選人得票數)
 */
export function parseCandidateTable(html) {
  const titleMatch = html.match(/<b>([^<]+)<\/b>/);
  const title = titleMatch ? stripTags(titleMatch[1]) : '';

  const seatsMatch = html.match(/應選人數:\s*(\d+)/);
  const seats = seatsMatch ? parseIntSafe(seatsMatch[1]) : 1;

  const stationsMatch = html.match(/已送投票所數\/總投票所數:\s*([\d,]+)\s*\/\s*([\d,]+)/);
  const reportedStations = stationsMatch ? parseIntSafe(stationsMatch[1]) : 0;
  const totalStations = stationsMatch ? parseIntSafe(stationsMatch[2]) : 0;

  const updatedMatch = html.match(/資料更新時間:(?:&nbsp;|\s)*([^<]+)/);
  const cecUpdatedAt = updatedMatch ? stripTags(updatedMatch[1]) : '';

  // Map column indices dynamically from <thead> so parser survives added columns (e.g. 當選註記)
  const theadMatch = html.match(/<thead>([\s\S]*?)<\/thead>/i);
  const colIdx = {
    no: 0,
    name: 1,
    gender: 2,
    votes: 3,
    votePct: 4,
    party: 5,
    elected: -1,
  };

  if (theadMatch) {
    const ths = [...theadMatch[1].matchAll(/<th[^>]*>([\s\S]*?)<\/th>/gi)].map((m) =>
      stripTags(m[1])
    );
    ths.forEach((label, idx) => {
      if (label.includes('號次')) colIdx.no = idx;
      else if (label.includes('姓名')) colIdx.name = idx;
      else if (label.includes('性別')) colIdx.gender = idx;
      else if (label.includes('得票數')) colIdx.votes = idx;
      else if (label.includes('得票率')) colIdx.votePct = idx;
      else if (label.includes('政黨')) colIdx.party = idx;
      else if (label.includes('當選') || label.includes('註記')) colIdx.elected = idx;
    });
  }

  const tbodyMatch = html.match(/<tbody>([\s\S]*?)<\/tbody>/i);
  const candidates = [];

  if (tbodyMatch) {
    const trMatches = tbodyMatch[1].matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi);
    for (const trMatch of trMatches) {
      const tds = [...trMatch[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((m) =>
        stripTags(m[1])
      );
      if (tds.length < 5) continue;

      const no = parseIntSafe(tds[colIdx.no]);
      const name = tds[colIdx.name] || '';
      if (!name) continue;

      const gender = colIdx.gender >= 0 ? tds[colIdx.gender] || '' : '';
      const votes = parseIntSafe(tds[colIdx.votes]);
      const votePct = parseFloatSafe(tds[colIdx.votePct]);
      const { party, partyFull } = normalizeParty(
        colIdx.party >= 0 ? tds[colIdx.party] : ''
      );
      const electedRaw = colIdx.elected >= 0 ? tds[colIdx.elected] || '' : '';
      const elected = /[*◎✓✔當選]/.test(electedRaw) || /<img[^>]+check|elected/i.test(trMatch[1]);

      candidates.push({
        no,
        name,
        gender,
        votes,
        votePct,
        party,
        partyFull,
        elected,
      });
    }
  }

  // Sort by votes desc, then candidate number asc for deterministic display
  const ranked = [...candidates].sort((a, b) => b.votes - a.votes || a.no - b.no);
  const totalCandidateVotes = ranked.reduce((acc, c) => acc + c.votes, 0);

  return {
    title,
    seats,
    reportedStations,
    totalStations,
    progressPct:
      totalStations > 0 ? Number(((reportedStations / totalStations) * 100).toFixed(2)) : 0,
    cecUpdatedAt,
    totalCandidateVotes,
    candidates: ranked,
  };
}

/**
 * Parse CEC SC HTML fragment (選舉概況)
 * Returns city summary (`總計`) and per-district outline metrics.
 */
export function parseOutlineTable(html) {
  const updatedMatch = html.match(/資料更新時間:(?:&nbsp;|\s)*([^<]+)/);
  const cecUpdatedAt = updatedMatch ? stripTags(updatedMatch[1]) : '';

  const tbodyMatch = html.match(/<tbody>([\s\S]*?)<\/tbody>/i);
  let summary = null;
  const byDistrict = {};

  if (tbodyMatch) {
    const trMatches = tbodyMatch[1].matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi);
    for (const trMatch of trMatches) {
      const tds = [...trMatch[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((m) =>
        stripTags(m[1])
      );
      if (tds.length < 6) continue;

      const areaName = tds[0];
      const row = {
        areaName,
        eligibleVoters: parseIntSafe(tds[1]),
        totalBallots: parseIntSafe(tds[2]),
        validVotes: parseIntSafe(tds[3]),
        invalidVotes: parseIntSafe(tds[4]),
        turnoutPct: parseFloatSafe(tds[5]),
      };

      if (areaName === '總計' || areaName === '合計') {
        summary = row;
      } else {
        byDistrict[areaName] = row;
      }
    }
  }

  return {
    cecUpdatedAt,
    summary,
    byDistrict,
  };
}
