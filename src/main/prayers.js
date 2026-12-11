// Accurate offline Islamic Prayer Times calculator (Egyptian General Authority of Survey by default)
const CITIES = {
  cairo: { nameAr: 'القاهرة', nameEn: 'Cairo', lat: 30.0444, lng: 31.2357, method: 'egypt' },
  alexandria: { nameAr: 'الإسكندرية', nameEn: 'Alexandria', lat: 31.2001, lng: 29.9187, method: 'egypt' },
  giza: { nameAr: 'الجيزة', nameEn: 'Giza', lat: 30.0131, lng: 31.2089, method: 'egypt' },
  mansoura: { nameAr: 'المنصورة', nameEn: 'Mansoura', lat: 31.0409, lng: 31.3785, method: 'egypt' },
  aswan: { nameAr: 'أسوان', nameEn: 'Aswan', lat: 24.0889, lng: 32.8998, method: 'egypt' },
  riyadh: { nameAr: 'الرياض', nameEn: 'Riyadh', lat: 24.7136, lng: 46.6753, method: 'makkah' },
  makkah: { nameAr: 'مكة المكرمة', nameEn: 'Makkah', lat: 21.3891, lng: 39.8579, method: 'makkah' },
  dubai: { nameAr: 'دبي', nameEn: 'Dubai', lat: 25.2048, lng: 55.2708, method: 'makkah' }
};

const METHODS = {
  egypt: { fajr: 19.5, isha: 17.5 },
  makkah: { fajr: 18.5, isha: 18.5 }
};

const D2R = Math.PI / 180;
const R2D = 180 / Math.PI;
const sin = (d) => Math.sin(d * D2R);
const cos = (d) => Math.cos(d * D2R);
const tan = (d) => Math.tan(d * D2R);
const asin = (x) => Math.asin(x) * R2D;
const acos = (x) => Math.acos(Math.max(-1, Math.min(1, x))) * R2D;
const atan2 = (y, x) => Math.atan2(y, x) * R2D;
const acot = (x) => Math.atan(1 / x) * R2D;
const fixAngle = (a) => ((a % 360) + 360) % 360;
const fixHour = (h) => ((h % 24) + 24) % 24;

function julianDate(year, month, day) {
  if (month <= 2) {
    year -= 1;
    month += 12;
  }
  const A = Math.floor(year / 100);
  const B = 2 - A + Math.floor(A / 4);
  return Math.floor(365.25 * (year + 4716)) + Math.floor(30.6001 * (month + 1)) + day + B - 1524.5;
}

function sunPosition(jd) {
  const D = jd - 2451545.0;
  const g = fixAngle(357.529 + 0.98560028 * D);
  const q = fixAngle(280.459 + 0.98564736 * D);
  const L = fixAngle(q + 1.915 * sin(g) + 0.020 * sin(2 * g));
  const e = 23.439 - 0.00000036 * D;
  const RA = atan2(cos(e) * sin(L), cos(L)) / 15;
  const eqt = q / 15 - fixHour(RA);
  const decl = asin(sin(e) * sin(L));
  return { decl, eqt };
}

function sunAngleTime(jd, lat, angle, isCcw) {
  const { decl, eqt } = sunPosition(jd);
  const noon = fixHour(12 - eqt);
  const t = acos((-sin(angle) - sin(decl) * sin(lat)) / (cos(decl) * cos(lat))) / 15;
  return noon + (isCcw ? -t : t);
}

function asrTime(jd, lat) {
  const { decl, eqt } = sunPosition(jd);
  const noon = fixHour(12 - eqt);
  const angle = -acot(1 + tan(Math.abs(lat - decl)));
  const t = acos((-sin(angle) - sin(decl) * sin(lat)) / (cos(decl) * cos(lat))) / 15;
  return noon + t;
}

function computeDayPrayers(dateObj, cityKey = 'cairo') {
  const city = CITIES[cityKey] || CITIES.cairo;
  const method = METHODS[city.method] || METHODS.egypt;
  const tzOffsetHours = -dateObj.getTimezoneOffset() / 60;
  const jd = julianDate(dateObj.getFullYear(), dateObj.getMonth() + 1, dateObj.getDate()) - city.lng / (15 * 24);
  const shift = tzOffsetHours - city.lng / 15;

  const { eqt } = sunPosition(jd + 0.5);
  const dhuhrH = fixHour(12 - eqt + shift);
  const fajrH = fixHour(sunAngleTime(jd + 0.25, city.lat, method.fajr, true) + shift);
  const sunriseH = fixHour(sunAngleTime(jd + 0.25, city.lat, 0.833, true) + shift);
  const asrH = fixHour(asrTime(jd + 0.65, city.lat) + shift);
  const maghribH = fixHour(sunAngleTime(jd + 0.75, city.lat, 0.833, false) + shift);
  const ishaH = fixHour(sunAngleTime(jd + 0.8, city.lat, method.isha, false) + shift);

  const toDate = (h) => {
    const d = new Date(dateObj.getFullYear(), dateObj.getMonth(), dateObj.getDate(), 0, 0, 0, 0);
    d.setMinutes(Math.round(h * 60));
    return d;
  };

  return [
    { key: 'fajr', nameAr: 'الفجر', nameEn: 'Fajr', time: toDate(fajrH) },
    { key: 'sunrise', nameAr: 'الشروق', nameEn: 'Sunrise', time: toDate(sunriseH) },
    { key: 'dhuhr', nameAr: 'الظهر', nameEn: 'Dhuhr', time: toDate(dhuhrH) },
    { key: 'asr', nameAr: 'العصر', nameEn: 'Asr', time: toDate(asrH) },
    { key: 'maghrib', nameAr: 'المغرب', nameEn: 'Maghrib', time: toDate(maghribH) },
    { key: 'isha', nameAr: 'العشاء', nameEn: 'Isha', time: toDate(ishaH) }
  ];
}

function getNextPrayerInfo(cityKey = 'cairo', now = new Date()) {
  const today = computeDayPrayers(now, cityKey);
  const tomorrowDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const tomorrow = computeDayPrayers(tomorrowDate, cityKey);
  const yesterdayDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  const yesterday = computeDayPrayers(yesterdayDate, cityKey);

  // Filter out sunrise for next obligatory prayer, or keep it — obligatory 5 prayers are best
  const fardToday = today.filter((p) => p.key !== 'sunrise');
  const fardTomorrow = tomorrow.filter((p) => p.key !== 'sunrise');
  const fardYesterday = yesterday.filter((p) => p.key !== 'sunrise');

  let next = fardToday.find((p) => p.time.getTime() > now.getTime());
  let prev = null;

  if (next) {
    const idx = fardToday.indexOf(next);
    prev = idx > 0 ? fardToday[idx - 1] : fardYesterday[fardYesterday.length - 1];
  } else {
    next = fardTomorrow[0];
    prev = fardToday[fardToday.length - 1];
  }

  const totalSpan = Math.max(1000, next.time.getTime() - prev.time.getTime());
  const elapsed = Math.max(0, now.getTime() - prev.time.getTime());
  const remainingMs = Math.max(0, next.time.getTime() - now.getTime());
  const progressPct = Math.max(0, Math.min(100, Math.round((elapsed / totalSpan) * 100)));

  const totalSec = Math.floor(remainingMs / 1000);
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const pad = (n) => String(n).padStart(2, '0');

  const city = CITIES[cityKey] || CITIES.cairo;
  return {
    cityKey: cityKey || 'cairo',
    cityNameAr: city.nameAr,
    cityNameEn: city.nameEn,
    nextKey: next.key,
    nextNameAr: next.nameAr,
    nextNameEn: next.nameEn,
    nextTimeIso: next.time.toISOString(),
    nextTimeFormatted: next.time.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' }),
    remainingStr: `${pad(hrs)}:${pad(mins)}:${pad(secs)}`,
    progressPct,
    todaySchedule: fardToday.map((p) => ({
      key: p.key,
      nameAr: p.nameAr,
      nameEn: p.nameEn,
      timeFormatted: p.time.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })
    }))
  };
}

module.exports = {
  CITIES,
  getNextPrayerInfo
};
