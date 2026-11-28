export const PARTY_META = {
  民進黨: { color: '#2E7D4F', bg: '#EAF6EE', border: '#A7D7B9', short: '民' },
  國民黨: { color: '#2B5B9E', bg: '#EBF2FA', border: '#B3CBE9', short: '國' },
  民眾黨: { color: '#23878C', bg: '#E9F7F7', border: '#A6DADC', short: '眾' },
  無黨籍: { color: '#6B655D', bg: '#F2EFE9', border: '#D4CCC0', short: '無' },
};

export function getPartyStyle(party) {
  return (
    PARTY_META[party] || {
      color: '#B56527',
      bg: '#FBF2E8',
      border: '#E8C9A4',
      short: (party || '他').slice(0, 1),
    }
  );
}

export function fmtNum(n) {
  if (n === null || n === undefined || Number.isNaN(Number(n))) return '—';
  return Number(n).toLocaleString('zh-TW');
}

export function fmtPct(n, digits = 2) {
  if (n === null || n === undefined || Number.isNaN(Number(n))) return '—';
  return `${Number(n).toFixed(digits)}%`;
}

export function fmtTimeOnly(isoStr) {
  if (!isoStr) return '—';
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return isoStr;
  return d.toLocaleTimeString('zh-TW', {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export const REGIONS = [
  { key: 'all', label: '全台 22 縣市' },
  { key: 'six', label: '六都直轄市' },
  { key: 'north', label: '北部' },
  { key: 'central', label: '中部' },
  { key: 'south', label: '南部' },
  { key: 'east', label: '東部' },
  { key: 'islands', label: '離島' },
];
