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

/**
 * Parse CEC Referendum HTML fragment (115年全國性公民投票 第22案)
 * Supports all 3 CEC table layouts:
 *   A) Multi-row horizontal table with 行政區/縣市 column (總計 + per-city rows)
 *   B) Single-row horizontal table without 行政區 column (standard CEC national votes table)
 *   C) Vertical key-value table (label cell + value cell)
 */
export function parseReferendumTable(html) {
  const stationsMatch = html.match(/已送投票所數\s*\/\s*總投票所數\s*[:：]\s*([\d,]+)\s*\/\s*([\d,]+)/);
  const reportedStations = stationsMatch ? parseIntSafe(stationsMatch[1]) : 0;
  const totalStations = stationsMatch ? parseIntSafe(stationsMatch[2]) : 0;

  const updatedMatch = html.match(/資料更新時間\s*[:：](?:&nbsp;|\s)*([^<]+)/);
  const cecUpdatedAt = updatedMatch ? stripTags(updatedMatch[1]) : '';

  const theadMatch = html.match(/<thead>([\s\S]*?)<\/thead>/i);
  const ths = theadMatch
    ? [...theadMatch[1].matchAll(/<th[^>]*>([\s\S]*?)<\/th>/gi)].map((m) => stripTags(m[1]))
    : [];

  const idxMap = {
    area: -1,
    agree: -1,
    disagree: -1,
    valid: -1,
    invalid: -1,
    ballots: -1,
    eligible: -1,
    turnout: -1,
    agreePctValid: -1,
    disagreePctValid: -1,
    agreePctEligible: -1,
  };

  ths.forEach((label, i) => {
    if (label.includes('行政區') || label.includes('縣市') || label.includes('地區')) {
      idxMap.area = i;
    } else if (label.includes('不同意') && (label.includes('率') || label.includes('%') || label.includes('比例') || label.includes('百分比'))) {
      idxMap.disagreePctValid = i;
    } else if (label.includes('不同意')) {
      idxMap.disagree = i;
    } else if (label.includes('同意') && label.includes('投票權人')) {
      idxMap.agreePctEligible = i;
    } else if (label.includes('同意') && (label.includes('率') || label.includes('%') || label.includes('比例') || label.includes('百分比'))) {
      idxMap.agreePctValid = i;
    } else if (label.includes('同意')) {
      idxMap.agree = i;
    } else if (label.includes('無效')) {
      idxMap.invalid = i;
    } else if (label.includes('有效')) {
      idxMap.valid = i;
    } else if (label.includes('投票權人')) {
      idxMap.eligible = i;
    } else if (label.includes('投票率')) {
      idxMap.turnout = i;
    } else if (label.includes('投票數')) {
      idxMap.ballots = i;
    }
  });

  const tbodyMatch = html.match(/<tbody>([\s\S]*?)<\/tbody>/i);
  let national = null;
  const byCity = [];

  if (tbodyMatch && idxMap.agree >= 0) {
    const trMatches = [...tbodyMatch[1].matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)];
    for (const trMatch of trMatches) {
      const tds = [...trMatch[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((m) =>
        stripTags(m[1])
      );
      if (tds.length < 2) continue;

      const areaName = idxMap.area >= 0 ? tds[idxMap.area] || '' : '全國';
      const agree = idxMap.agree >= 0 ? parseIntSafe(tds[idxMap.agree]) : 0;
      const disagree = idxMap.disagree >= 0 ? parseIntSafe(tds[idxMap.disagree]) : 0;
      const validVotes = idxMap.valid >= 0 ? parseIntSafe(tds[idxMap.valid]) : agree + disagree;
      const invalidVotes = idxMap.invalid >= 0 ? parseIntSafe(tds[idxMap.invalid]) : 0;
      const totalBallots =
        idxMap.ballots >= 0 ? parseIntSafe(tds[idxMap.ballots]) : validVotes + invalidVotes;
      const eligibleVoters = idxMap.eligible >= 0 ? parseIntSafe(tds[idxMap.eligible]) : 0;
      const turnoutPct =
        idxMap.turnout >= 0
          ? parseFloatSafe(tds[idxMap.turnout])
          : eligibleVoters > 0
            ? Number(((totalBallots / eligibleVoters) * 100).toFixed(2))
            : 0;
      const agreePct =
        idxMap.agreePctValid >= 0
          ? parseFloatSafe(tds[idxMap.agreePctValid])
          : validVotes > 0
            ? Number(((agree / validVotes) * 100).toFixed(2))
            : 0;
      const disagreePct =
        idxMap.disagreePctValid >= 0
          ? parseFloatSafe(tds[idxMap.disagreePctValid])
          : validVotes > 0
            ? Number(((disagree / validVotes) * 100).toFixed(2))
            : 0;

      const row = {
        areaName,
        agree,
        disagree,
        agreePct,
        disagreePct,
        validVotes,
        invalidVotes,
        totalBallots,
        eligibleVoters,
        turnoutPct,
      };

      if (
        idxMap.area === -1 ||
        areaName === '總計' ||
        areaName === '全國' ||
        areaName === '合計' ||
        trMatches.length === 1
      ) {
        if (!national || areaName === '總計' || areaName === '全國') {
          national = row;
        } else {
          byCity.push(row);
        }
      } else {
        byCity.push(row);
      }
    }
  }

  // Fallback Layout C: vertical key-value table (e.g. <tr><th>同意票數</th><td>...</td></tr>)
  if (!national) {
    const kv = {};
    const allTrs = [...html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)];
    for (const trMatch of allTrs) {
      const cells = [...trMatch[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((m) =>
        stripTags(m[1])
      );
      if (cells.length >= 2) {
        const label = cells[0];
        const val = cells[1];
        if (label.includes('不同意') && !label.includes('率') && !label.includes('%')) kv.disagree = parseIntSafe(val);
        else if (label.includes('同意') && !label.includes('率') && !label.includes('%') && !label.includes('權人')) kv.agree = parseIntSafe(val);
        else if (label.includes('無效')) kv.invalidVotes = parseIntSafe(val);
        else if (label.includes('有效')) kv.validVotes = parseIntSafe(val);
        else if (label.includes('投票權人')) kv.eligibleVoters = parseIntSafe(val);
        else if (label.includes('投票率')) kv.turnoutPct = parseFloatSafe(val);
        else if (label.includes('投票數')) kv.totalBallots = parseIntSafe(val);
      }
    }
    if (kv.agree !== undefined || kv.disagree !== undefined) {
      const agree = kv.agree || 0;
      const disagree = kv.disagree || 0;
      const validVotes = kv.validVotes ?? agree + disagree;
      const invalidVotes = kv.invalidVotes || 0;
      const totalBallots = kv.totalBallots ?? validVotes + invalidVotes;
      const eligibleVoters = kv.eligibleVoters || 0;
      national = {
        areaName: '全國',
        agree,
        disagree,
        agreePct: validVotes > 0 ? Number(((agree / validVotes) * 100).toFixed(2)) : 0,
        disagreePct: validVotes > 0 ? Number(((disagree / validVotes) * 100).toFixed(2)) : 0,
        validVotes,
        invalidVotes,
        totalBallots,
        eligibleVoters,
        turnoutPct:
          kv.turnoutPct ??
          (eligibleVoters > 0 ? Number(((totalBallots / eligibleVoters) * 100).toFixed(2)) : 0),
      };
    }
  }

  return {
    reportedStations,
    totalStations,
    progressPct:
      totalStations > 0 ? Number(((reportedStations / totalStations) * 100).toFixed(2)) : 0,
    cecUpdatedAt,
    national,
    byCity,
  };
}

