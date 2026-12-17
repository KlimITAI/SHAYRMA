function pad2(value) {
  return String(value).padStart(2, '0');
}

export function formatMinutesAsClock(totalMinutes) {
  const safe = ((totalMinutes % 1440) + 1440) % 1440;
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  return `${pad2(h)}:${pad2(m)}`;
}

export function getZonedParts(date = new Date(), timeZone = 'Asia/Novokuznetsk') {
  try {
    const formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
    const parts = formatter.formatToParts(date);
    const get = (type) => parts.find((p) => p.type === type)?.value || '00';
    const rawHour = Number.parseInt(get('hour'), 10);
    const hour = rawHour === 24 ? 0 : rawHour;
    const minute = Number.parseInt(get('minute'), 10);
    const second = Number.parseInt(get('second'), 10);
    const dateStr = `${get('year')}-${get('month')}-${get('day')}`;
    return { dateStr, hour, minute, second };
  } catch {
    const hour = date.getHours();
    const minute = date.getMinutes();
    const second = date.getSeconds();
    const dateStr = `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
    return { dateStr, hour, minute, second };
  }
}

export function getShopDateString(date = new Date(), timeZone = 'Asia/Novokuznetsk') {
  return getZonedParts(date, timeZone).dateStr;
}

export function formatShopLocalStamp(date = new Date(), timeZone = 'Asia/Novokuznetsk') {
  const { dateStr, hour, minute, second } = getZonedParts(date, timeZone);
  return {
    dateStr,
    timeFilePart: `${pad2(hour)}-${pad2(minute)}-${pad2(second)}`,
    localLabel: `${dateStr} ${pad2(hour)}:${pad2(minute)}:${pad2(second)}`,
  };
}

/**
 * Evaluates shop opening hours (10:00-21:00) and the 20-minute online cutoff (20:40).
 */
export function getShopScheduleState(now = new Date(), shopConfig = {}) {
  const openHour = Number.isFinite(shopConfig.openHour) ? shopConfig.openHour : 10;
  const closeHour = Number.isFinite(shopConfig.closeHour) ? shopConfig.closeHour : 21;
  const cutoffMinutes = Number.isFinite(shopConfig.cutoffMinutes) ? shopConfig.cutoffMinutes : 20;
  const timeZone = shopConfig.timezone || 'Asia/Novokuznetsk';

  const { dateStr, hour, minute } = getZonedParts(now, timeZone);
  const currentMinutes = hour * 60 + minute;
  const openTotal = openHour * 60;
  const closeTotal = closeHour * 60;
  const cutoffTotal = Math.max(openTotal, closeTotal - cutoffMinutes);

  const openLabel = formatMinutesAsClock(openTotal);
  const closeLabel = formatMinutesAsClock(closeTotal);
  const cutoffLabel = formatMinutesAsClock(cutoffTotal);

  const isOpenForBusiness = currentMinutes >= openTotal && currentMinutes < closeTotal;
  const isAcceptingOnlineOrders = currentMinutes >= openTotal && currentMinutes < cutoffTotal;

  let blockedReason = null;
  if (!isAcceptingOnlineOrders) {
    blockedReason =
      currentMinutes >= cutoffTotal && currentMinutes < closeTotal
        ? `Онлайн-заказы закрываются за ${cutoffMinutes} мин до закрытия (в ${cutoffLabel}). Точка работает до ${closeLabel}.`
        : `Приём онлайн-заказов работает с ${openLabel} до ${cutoffLabel} (за ${cutoffMinutes} мин до закрытия в ${closeLabel}).`;
  }

  return {
    dateStr,
    currentTimeLabel: formatMinutesAsClock(currentMinutes),
    openLabel,
    closeLabel,
    cutoffLabel,
    cutoffMinutes,
    isOpenForBusiness,
    isAcceptingOnlineOrders,
    blockedReason,
  };
}
