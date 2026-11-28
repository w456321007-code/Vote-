import crypto from 'node:crypto';

/**
 * Computes a deterministic SHA-256 fingerprint for a tally snapshot so
 * integrity and change detection are mathematically verifiable.
 */
export function computeChecksum(cityCode, tc) {
  const canonical = {
    c: cityCode,
    r: tc.reportedStations,
    t: tc.totalStations,
    v: tc.candidates.map((x) => [x.no, x.votes, x.elected ? 1 : 0]).sort((a, b) => a[0] - b[0]),
  };
  return crypto.createHash('sha256').update(JSON.stringify(canonical)).digest('hex').slice(0, 16);
}

/**
 * Validates incoming CEC TC + SC data against mathematical invariants and
 * previous verified state (anti-rollback guard against stale CDN edges).
 */
export function validateAndEnrichCity({ meta, tc, sc, prev }) {
  const issues = [];
  let rejectedRollback = false;

  // 1. Structural sanity checks
  if (!tc || !Array.isArray(tc.candidates) || tc.candidates.length === 0) {
    return {
      ok: false,
      rejectedRollback: false,
      reason: 'EMPTY_CANDIDATES',
      issues: ['候選人資料為空'],
    };
  }

  if (tc.totalStations > 0 && tc.reportedStations > tc.totalStations) {
    issues.push(`已送投開票所數 (${tc.reportedStations}) 大於總投開票所數 (${tc.totalStations})`);
  }

  // 2. Anti-rollback guard against out-of-sync CDN edge nodes
  if (prev && prev.reportedStations > 0) {
    if (tc.reportedStations < prev.reportedStations) {
      rejectedRollback = true;
      issues.push(
        `偵測到上游 CDN 舊節點回退（投票所 ${tc.reportedStations} < 已記錄 ${prev.reportedStations}），已自動攔截保護`
      );
    } else if (
      tc.reportedStations === prev.reportedStations &&
      tc.totalCandidateVotes < prev.totalCandidateVotes
    ) {
      rejectedRollback = true;
      issues.push(
        `偵測到總票數異常回退（${tc.totalCandidateVotes} < ${prev.totalCandidateVotes}），已自動攔截保護`
      );
    }
  }

  if (rejectedRollback) {
    return {
      ok: false,
      rejectedRollback: true,
      reason: 'CDN_STALE_ROLLBACK',
      issues,
    };
  }

  // 3. Cross-table reconciliation between TC (候選人得票) and SC (選舉概況)
  let reconciliationStatus = 'VERIFIED';
  const scSummary = sc?.summary || null;

  if (scSummary) {
    // Valid + Invalid === Total ballots
    if (scSummary.validVotes + scSummary.invalidVotes !== scSummary.totalBallots) {
      issues.push(
        `有效票(${scSummary.validVotes}) + 無效票(${scSummary.invalidVotes}) ≠ 總投票數(${scSummary.totalBallots})`
      );
      reconciliationStatus = 'WARNING';
    }
    // Total ballots <= Eligible voters
    if (scSummary.eligibleVoters > 0 && scSummary.totalBallots > scSummary.eligibleVoters) {
      issues.push(`投票數(${scSummary.totalBallots}) 大於選舉人數(${scSummary.eligibleVoters})`);
      reconciliationStatus = 'WARNING';
    }
    // TC sum(candidate.votes) === SC validVotes (allow brief 1-min lag between TC & SC edge files)
    if (tc.totalCandidateVotes !== scSummary.validVotes) {
      if (tc.cecUpdatedAt && sc.cecUpdatedAt && tc.cecUpdatedAt !== sc.cecUpdatedAt) {
        reconciliationStatus = 'SYNCING';
      } else {
        // Sometimes CEC writes TC and SC sequentially within the same minute window
        const diff = Math.abs(tc.totalCandidateVotes - scSummary.validVotes);
        if (diff > 0) {
          reconciliationStatus = 'SYNCING';
          issues.push(
            `TC 候選人總票(${tc.totalCandidateVotes.toLocaleString()}) 與 SC 有效票(${scSummary.validVotes.toLocaleString()}) 暫時差異 ${diff.toLocaleString()} 票（中選會分檔更新中）`
          );
        }
      }
    }
  }

  // Percentage sum check (rounding tolerance ±0.5%)
  if (tc.totalCandidateVotes > 0) {
    const pctSum = tc.candidates.reduce((acc, c) => acc + c.votePct, 0);
    if (Math.abs(pctSum - 100) > 0.5) {
      issues.push(`得票率加總 ${pctSum.toFixed(2)}% 超出四捨五入容許範圍`);
      if (reconciliationStatus === 'VERIFIED') reconciliationStatus = 'WARNING';
    }
  }

  // 4. Compute exact deltas from previous snapshot
  const prevCandMap = new Map((prev?.candidates || []).map((c) => [c.no, c]));
  const enrichedCandidates = tc.candidates.map((c, idx) => {
    const old = prevCandMap.get(c.no);
    const deltaVotes = old ? Math.max(0, c.votes - old.votes) : 0;
    return {
      ...c,
      rank: idx + 1,
      deltaVotes,
    };
  });

  const leader = enrichedCandidates[0] || null;
  const runnerUp = enrichedCandidates[1] || null;
  const leadMarginVotes = leader && runnerUp ? leader.votes - runnerUp.votes : leader?.votes || 0;
  const leadMarginPct =
    leader && runnerUp ? Number((leader.votePct - runnerUp.votePct).toFixed(2)) : leader?.votePct || 0;

  const isComplete = tc.totalStations > 0 && tc.reportedStations >= tc.totalStations;
  const isOfficialElected = enrichedCandidates.some((c) => c.elected);
  const deltaStations = prev ? Math.max(0, tc.reportedStations - prev.reportedStations) : 0;
  const deltaTotalVotes = prev ? Math.max(0, tc.totalCandidateVotes - prev.totalCandidateVotes) : 0;

  const prevLeaderNo = prev?.candidates?.[0]?.no ?? null;
  const leadChanged =
    Boolean(prev && prev.totalCandidateVotes > 0 && leader && prevLeaderNo !== null && leader.no !== prevLeaderNo);

  const justCompleted = Boolean(prev && !prev.isComplete && isComplete);

  // Mathematical winner projection & official elected status
  const remainingStations = Math.max(0, tc.totalStations - tc.reportedStations);
  const avgVotesPerStation =
    tc.reportedStations > 0 ? tc.totalCandidateVotes / tc.reportedStations : 0;
  const estRemainingVotes = Math.round(remainingStations * avgVotesPerStation);
  // Conservative 1.35x upper bound on remaining valid votes to prevent premature calls
  const conservativeMaxRemaining = Math.round(estRemainingVotes * 1.35);
  const runnerUpNeededPct =
    estRemainingVotes > 0 && leader && runnerUp
      ? Number(((0.5 + leadMarginVotes / (2 * estRemainingVotes)) * 100).toFixed(1))
      : null;

  let callStatus = 'COUNTING';
  let callLabel = '開票中';
  let callReason = `尚餘 ${remainingStations.toLocaleString()} 個投開票所開票中`;

  if (leader && leader.votes > 0 && (isOfficialElected || isComplete)) {
    callStatus = 'ELECTED';
    callLabel = isOfficialElected ? '中選會公告當選' : '開票完成當選';
    callReason = isOfficialElected
      ? '中央選舉委員會已標記當選註記'
      : `全部 ${tc.totalStations.toLocaleString()} 個投開票所已 100% 開出`;
  } else if (
    leader &&
    leader.votes > 0 &&
    tc.progressPct >= 50 &&
    leadMarginVotes > conservativeMaxRemaining
  ) {
    callStatus = 'PROJECTED';
    callLabel = '推估當選';
    callReason = `領先差距 ${leadMarginVotes.toLocaleString()} 票，已超過剩餘 ${remainingStations} 所保守上限（約 ${conservativeMaxRemaining.toLocaleString()} 票）`;
  } else if (
    leader &&
    leader.votes > 0 &&
    tc.progressPct >= 70 &&
    runnerUpNeededPct !== null &&
    runnerUpNeededPct >= 72
  ) {
    callStatus = 'LIKELY';
    callLabel = '領先穩固';
    callReason = `對手須在剩餘選票取得約 ${Math.min(99.9, runnerUpNeededPct)}% 以上才有機會逆轉`;
  }

  const electionCall = {
    status: callStatus, // ELECTED | PROJECTED | LIKELY | COUNTING
    label: callLabel,
    winner:
      (callStatus === 'ELECTED' || callStatus === 'PROJECTED') && leader
        ? {
            no: leader.no,
            name: leader.name,
            party: leader.party,
            votes: leader.votes,
            votePct: leader.votePct,
          }
        : null,
    remainingStations,
    estRemainingVotes,
    conservativeMaxRemaining,
    runnerUpNeededPct: runnerUpNeededPct !== null && runnerUpNeededPct > 100 ? null : runnerUpNeededPct,
    reason: callReason,
  };

  const prevCallStatus = prev?.electionCall?.status || 'COUNTING';
  const justCalledWinner =
    (callStatus === 'ELECTED' && prevCallStatus !== 'ELECTED') ||
    (callStatus === 'PROJECTED' && prevCallStatus !== 'PROJECTED' && prevCallStatus !== 'ELECTED');

  const checksum = computeChecksum(meta.code, tc);
  const changed =
    !prev ||
    prev.checksum !== checksum ||
    prev.cecUpdatedAt !== tc.cecUpdatedAt ||
    prevCallStatus !== callStatus;

  const snapshot = {
    code: meta.code,
    order: meta.order,
    name: meta.name,
    en: meta.en,
    kind: meta.kind,
    isSix: meta.isSix,
    region: meta.region,
    regionLabel: meta.regionLabel,
    districtCount: meta.districts.length,
    reportedStations: tc.reportedStations,
    totalStations: tc.totalStations,
    progressPct: tc.progressPct,
    deltaStations,
    totalCandidateVotes: tc.totalCandidateVotes,
    deltaTotalVotes,
    leadMarginVotes,
    leadMarginPct,
    isComplete,
    isOfficialElected,
    electionCall,
    candidates: enrichedCandidates,
    outline: scSummary
      ? {
          eligibleVoters: scSummary.eligibleVoters,
          totalBallots: scSummary.totalBallots,
          validVotes: scSummary.validVotes,
          invalidVotes: scSummary.invalidVotes,
          turnoutPct: scSummary.turnoutPct,
          cecUpdatedAt: sc.cecUpdatedAt,
        }
      : prev?.outline || null,
    cecUpdatedAt: tc.cecUpdatedAt,
    fetchedAt: new Date().toISOString(),
    checksum,
    verification: {
      status: reconciliationStatus,
      issues,
      checkedAt: new Date().toISOString(),
    },
  };

  return {
    ok: true,
    rejectedRollback: false,
    changed,
    leadChanged,
    justCompleted,
    justCalledWinner,
    snapshot,
  };
}
