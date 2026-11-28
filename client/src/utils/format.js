export const PARTY_META = {
  民進黨: { color: '#168A47', bg: '#ECFDF3', border: '#A7F3D0', short: '民' },
  國民黨: { color: '#1A4FD6', bg: '#EFF6FF', border: '#BFDBFE', short: '國' },
  民眾黨: { color: '#0E9AA7', bg: '#ECFEFF', border: '#A5F3FC', short: '眾' },
  無黨籍: { color: '#64748B', bg: '#F1F5F9', border: '#CBD5E1', short: '無' },
};

export function getPartyStyle(party) {
  return (
    PARTY_META[party] || {
      color: '#B45309',
      bg: '#FFFBEB',
      border: '#FDE68A',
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
