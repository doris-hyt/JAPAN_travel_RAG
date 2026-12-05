// 資訊連結由程式依名稱產生，不使用 AI 給的網址（常是編造的）。
const q = encodeURIComponent;
export function linksFor(name, query) {
  return [
    { label: 'Google 地圖', url: `https://www.google.com/maps/search/?api=1&query=${q(query || name)}` },
    { label: 'Google 搜尋', url: `https://www.google.com/search?q=${q(name + ' 旅遊')}` },
  ];
}

// 類型建議的 Google 地圖搜尋：關鍵字後面接主景點的地名，搜尋結果會以那個景點周邊為主，不會散到整個城市
// （Google 怎麼排序由它決定，程式沒辦法保證距離；使用者在地圖上看到的距離才準）
export const nearbyUrl = (keywords, centerQuery) =>
  `https://www.google.com/maps/search/?api=1&query=${q(`${keywords || ''} ${centerQuery || ''}`.replace(/,\s*/g, ' ').replace(/\s+/g, ' ').trim())}`;

// 「怎麼去」：開 Google 地圖的大眾運輸路線，班次與時間由地圖即時提供，本站不存。
export const routeUrl = (fromQuery, toQuery) =>
  `https://www.google.com/maps/dir/?api=1&origin=${q(fromQuery)}&destination=${q(toQuery)}&travelmode=transit`;
