const SVG_NS = "http://www.w3.org/2000/svg";
const SPRITE_ID = "mb-icon-sprite";

const SYMBOL_SPECS = [
  ["icon-mb-symbol","0 0 256 256",[["path",{"fill":"var(--brand-brown, #6D3400)","fill-rule":"evenodd","d":"M 36.52 71.12 C 36.52 43.12 49.96 34.16 81.32 33.6 C 112.68 33.04 137.32 33.26 161.96 36.4 C 187.72 39.76 203.4 52.08 203.4 72.24 C 203.4 91.28 191.08 102.48 168.68 104.72 L 103.72 104.72 C 88.04 104.72 76.84 114.8 76.84 129.36 C 76.84 143.92 88.04 154 103.72 154 L 173.16 154 C 197.8 156.24 210.12 168.56 210.12 187.6 C 210.12 213.36 179.88 223.44 126.12 223.44 L 76.84 223.44 C 48.84 223.44 36.52 213.36 36.52 187.6 Z M 76.84 66.64 C 76.84 62.16 79.08 59.92 83.56 59.92 L 132.84 59.92 C 153 59.92 165.32 63.84 165.32 72.8 C 165.32 81.76 153 85.12 132.84 85.12 L 83.56 85.12 C 79.08 85.12 76.84 82.88 76.84 78.4 Z M 76.84 180.88 C 76.84 176.4 79.08 174.16 83.56 174.16 L 137.32 174.16 C 159.72 174.16 172.04 178.08 172.04 187.04 C 172.04 196 159.72 199.92 137.32 199.92 L 83.56 199.92 C 79.08 199.92 76.84 197.68 76.84 193.2 Z"}],["rect",{"x":"91.4","y":"117.04","width":"128.8","height":"24.64","rx":"12.32","fill":"var(--brand-secondary, #F6821F)"}]]],
  ["icon-mb-symbol-amber","0 0 256 256",[["path",{"fill":"var(--brand-brown, #6D3400)","fill-rule":"evenodd","d":"M 36.52 71.12 C 36.52 43.12 49.96 34.16 81.32 33.6 C 112.68 33.04 137.32 33.26 161.96 36.4 C 187.72 39.76 203.4 52.08 203.4 72.24 C 203.4 91.28 191.08 102.48 168.68 104.72 L 103.72 104.72 C 88.04 104.72 76.84 114.8 76.84 129.36 C 76.84 143.92 88.04 154 103.72 154 L 173.16 154 C 197.8 156.24 210.12 168.56 210.12 187.6 C 210.12 213.36 179.88 223.44 126.12 223.44 L 76.84 223.44 C 48.84 223.44 36.52 213.36 36.52 187.6 Z M 76.84 66.64 C 76.84 62.16 79.08 59.92 83.56 59.92 L 132.84 59.92 C 153 59.92 165.32 63.84 165.32 72.8 C 165.32 81.76 153 85.12 132.84 85.12 L 83.56 85.12 C 79.08 85.12 76.84 82.88 76.84 78.4 Z M 76.84 180.88 C 76.84 176.4 79.08 174.16 83.56 174.16 L 137.32 174.16 C 159.72 174.16 172.04 178.08 172.04 187.04 C 172.04 196 159.72 199.92 137.32 199.92 L 83.56 199.92 C 79.08 199.92 76.84 197.68 76.84 193.2 Z"}],["rect",{"x":"91.4","y":"117.04","width":"128.8","height":"24.64","rx":"12.32","fill":"var(--brand-primary, #FFE538)"}]]],
  ["icon-mb-mono","0 0 256 256",[["path",{"fill":"currentColor","fill-rule":"evenodd","d":"M 36.52 71.12 C 36.52 43.12 49.96 34.16 81.32 33.6 C 112.68 33.04 137.32 33.26 161.96 36.4 C 187.72 39.76 203.4 52.08 203.4 72.24 C 203.4 91.28 191.08 102.48 168.68 104.72 L 103.72 104.72 C 88.04 104.72 76.84 114.8 76.84 129.36 C 76.84 143.92 88.04 154 103.72 154 L 173.16 154 C 197.8 156.24 210.12 168.56 210.12 187.6 C 210.12 213.36 179.88 223.44 126.12 223.44 L 76.84 223.44 C 48.84 223.44 36.52 213.36 36.52 187.6 Z M 76.84 66.64 C 76.84 62.16 79.08 59.92 83.56 59.92 L 132.84 59.92 C 153 59.92 165.32 63.84 165.32 72.8 C 165.32 81.76 153 85.12 132.84 85.12 L 83.56 85.12 C 79.08 85.12 76.84 82.88 76.84 78.4 Z M 76.84 180.88 C 76.84 176.4 79.08 174.16 83.56 174.16 L 137.32 174.16 C 159.72 174.16 172.04 178.08 172.04 187.04 C 172.04 196 159.72 199.92 137.32 199.92 L 83.56 199.92 C 79.08 199.92 76.84 197.68 76.84 193.2 Z"}],["rect",{"x":"91.4","y":"117.04","width":"128.8","height":"24.64","rx":"12.32","fill":"currentColor","opacity":"0.55"}]]],
  ["ico-tray","0 0 24 24",[["path",{"fill":"none","stroke":"currentColor","stroke-width":"1.9","stroke-linecap":"round","stroke-linejoin":"round","d":"M 2.5 11.5 C 2.5 9.8 3.8 8.5 5.5 8.5 L 18.5 8.5 C 20.2 8.5 21.5 9.8 21.5 11.5 L 20.5 16.5 C 20.2 18 18.9 19 17.4 19 L 6.6 19 C 5.1 19 3.8 18 3.5 16.5 Z"}],["path",{"fill":"none","stroke":"currentColor","stroke-width":"1.6","stroke-linecap":"round","stroke-linejoin":"round","d":"M 5.4 12 L 5.8 15.2 M 18.6 12 L 18.2 15.2"}],["path",{"fill":"none","stroke":"currentColor","stroke-width":"1.6","stroke-linecap":"round","stroke-linejoin":"round","d":"M 8 15.5 L 16 15.5"}],["path",{"fill":"none","stroke":"currentColor","stroke-width":"1.5","stroke-linecap":"round","stroke-linejoin":"round","d":"M 4.5 11.5 L 19.5 11.5"}]]],
  ["ico-plus","0 0 24 24",[["path",{"fill":"none","stroke":"currentColor","stroke-width":"1.9","stroke-linecap":"round","stroke-linejoin":"round","d":"M 12 5 L 12 19 M 5 12 L 19 12"}]]],
  ["ico-minus","0 0 24 24",[["path",{"fill":"none","stroke":"currentColor","stroke-width":"1.9","stroke-linecap":"round","stroke-linejoin":"round","d":"M 5 12 L 19 12"}]]],
  ["ico-bin","0 0 24 24",[["g",{"class":"ico-bin__lid"},[["path",{"fill":"none","stroke":"currentColor","stroke-width":"1.9","stroke-linecap":"round","stroke-linejoin":"round","d":"M 4 7 L 20 7"}],["path",{"fill":"none","stroke":"currentColor","stroke-width":"1.9","stroke-linecap":"round","stroke-linejoin":"round","d":"M 9 7 L 9.5 4.8 C 9.7 4.2 10.2 3.8 10.9 3.8 L 13.1 3.8 C 13.8 3.8 14.3 4.2 14.5 4.8 L 15 7"}]]],["path",{"fill":"none","stroke":"currentColor","stroke-width":"1.9","stroke-linecap":"round","stroke-linejoin":"round","d":"M 6 7.5 L 7.1 18.8 C 7.2 19.8 8 20.5 9 20.5 L 15 20.5 C 16 20.5 16.8 19.8 16.9 18.8 L 18 7.5"}],["path",{"fill":"none","stroke":"currentColor","stroke-width":"1.7","stroke-linecap":"round","stroke-linejoin":"round","d":"M 10.2 11 L 10.5 17 M 13.8 11 L 13.5 17"}]]],
  ["ico-chevron","0 0 24 24",[["path",{"fill":"none","stroke":"currentColor","stroke-width":"1.9","stroke-linecap":"round","stroke-linejoin":"round","d":"M 6 9 L 12 15 L 18 9"}]]],
  ["ico-arrow-back","0 0 24 24",[["path",{"fill":"none","stroke":"currentColor","stroke-width":"1.9","stroke-linecap":"round","stroke-linejoin":"round","d":"M 19 12 L 5.5 12 M 11.5 6 L 5.5 12 L 11.5 18"}]]],
  ["ico-arrow-right","0 0 24 24",[["path",{"fill":"none","stroke":"currentColor","stroke-width":"1.9","stroke-linecap":"round","stroke-linejoin":"round","d":"M 5 12 L 18.5 12 M 12.5 6 L 18.5 12 L 12.5 18"}]]],
  ["ico-search","0 0 24 24",[["path",{"fill":"none","stroke":"currentColor","stroke-width":"1.9","stroke-linecap":"round","stroke-linejoin":"round","d":"M 10.5 4 C 14.09 4 17 6.91 17 10.5 C 17 14.09 14.09 17 10.5 17 C 6.91 17 4 14.09 4 10.5 C 4 6.91 6.91 4 10.5 4 Z"}],["path",{"fill":"none","stroke":"currentColor","stroke-width":"1.5","stroke-linecap":"round","stroke-linejoin":"round","d":"M 7.06 8.89 C 7.53 7.88 8.43 7.12 9.52 6.83"}],["path",{"fill":"none","stroke":"currentColor","stroke-width":"1.9","stroke-linecap":"round","stroke-linejoin":"round","d":"M 15.3 15.3 L 20.3 20.3"}]]],
  ["ico-close","0 0 24 24",[["path",{"fill":"none","stroke":"currentColor","stroke-width":"1.9","stroke-linecap":"round","stroke-linejoin":"round","d":"M 6 6 L 18 18 M 18 6 L 6 18"}]]],
  ["ico-pin","0 0 24 24",[["path",{"fill":"currentColor","d":"M 12 2.8 C 15.8 2.8 18.7 5.7 18.7 9.4 C 18.7 13.4 14.5 16.9 12.6 18.5 C 12.25 18.8 11.75 18.8 11.4 18.5 C 9.5 16.9 5.3 13.4 5.3 9.4 C 5.3 5.7 8.2 2.8 12 2.8 Z M 12 6.7 C 10.51 6.7 9.3 7.91 9.3 9.4 C 9.3 10.89 10.51 12.1 12 12.1 C 13.49 12.1 14.7 10.89 14.7 9.4 C 14.7 7.91 13.49 6.7 12 6.7 Z","fill-rule":"evenodd"}],["path",{"fill":"none","stroke":"currentColor","stroke-width":"1.9","stroke-linecap":"round","stroke-linejoin":"round","d":"M 7 21 L 17 21"}]]],
  ["ico-check","0 0 24 24",[["path",{"fill":"none","stroke":"currentColor","stroke-width":"2","stroke-linecap":"round","stroke-linejoin":"round","d":"M 4.5 12.5 L 9.5 17.5 L 19.5 6.5","class":"ico-check__path","pathLength":"1"}]]],
  ["ico-receipt","0 0 24 24",[["path",{"fill":"none","stroke":"currentColor","stroke-width":"1.9","stroke-linecap":"round","stroke-linejoin":"round","d":"M 5.5 5 C 5.5 4.2 6.2 3.5 7 3.5 L 17 3.5 C 17.8 3.5 18.5 4.2 18.5 5 L 18.5 20.5 L 16.3 18.8 L 14.2 20.5 L 12 18.8 L 9.8 20.5 L 7.7 18.8 L 5.5 20.5 Z"}],["path",{"fill":"none","stroke":"currentColor","stroke-width":"1.7","stroke-linecap":"round","stroke-linejoin":"round","d":"M 8.5 8 L 15.5 8 M 8.5 11.5 L 15.5 11.5 M 8.5 15 L 13 15"}]]],
  ["ico-counter","0 0 24 24",[["path",{"fill":"none","stroke":"currentColor","stroke-width":"1.9","stroke-linecap":"round","stroke-linejoin":"round","d":"M 3.5 8.5 L 5 4.5 L 19 4.5 L 20.5 8.5 Z"}],["path",{"fill":"none","stroke":"currentColor","stroke-width":"1.5","stroke-linecap":"round","stroke-linejoin":"round","d":"M 9.2 4.5 L 8.6 8.5 M 14.8 4.5 L 15.4 8.5"}],["path",{"fill":"none","stroke":"currentColor","stroke-width":"1.9","stroke-linecap":"round","stroke-linejoin":"round","d":"M 5.5 8.5 L 5.5 14.5 M 18.5 8.5 L 18.5 14.5 M 3 14.5 L 21 14.5 M 4.5 14.5 L 4.5 20 L 19.5 20 L 19.5 14.5"}]]],
  ["ico-delivery","0 0 24 24",[["path",{"fill":"none","stroke":"currentColor","stroke-width":"1.9","stroke-linecap":"round","stroke-linejoin":"round","d":"M 3 7.5 L 14.5 7.5 L 14.5 16.5 L 3 16.5 Z"}],["path",{"fill":"none","stroke":"currentColor","stroke-width":"1.9","stroke-linecap":"round","stroke-linejoin":"round","d":"M 14.5 10.5 L 18.5 10.5 L 21 13.5 L 21 16.5 L 14.5 16.5"}],["circle",{"cx":"7.5","cy":"18","r":"2","fill":"none","stroke":"currentColor","stroke-width":"1.9"}],["circle",{"cx":"17.5","cy":"18","r":"2","fill":"none","stroke":"currentColor","stroke-width":"1.9"}],["path",{"fill":"none","stroke":"currentColor","stroke-width":"1.6","stroke-linecap":"round","d":"M 6 11 L 11 11"}]]],
  ["ico-cash","0 0 24 24",[["rect",{"x":"3","y":"6.5","width":"18","height":"11","rx":"2","fill":"none","stroke":"currentColor","stroke-width":"1.9"}],["circle",{"cx":"12","cy":"12","r":"2.5","fill":"none","stroke":"currentColor","stroke-width":"1.8"}],["path",{"fill":"none","stroke":"currentColor","stroke-width":"1.6","stroke-linecap":"round","d":"M 6.5 9.5 L 6.5 14.5 M 17.5 9.5 L 17.5 14.5"}]]],
  ["ico-bag","0 0 24 24",[["path",{"fill":"none","stroke":"currentColor","stroke-width":"1.9","stroke-linecap":"round","stroke-linejoin":"round","d":"M 5.5 8.5 L 18.5 8.5 L 19.5 19 C 19.6 19.8 18.9 20.5 18 20.5 L 6 20.5 C 5.1 20.5 4.4 19.8 4.5 19 Z"}],["path",{"fill":"none","stroke":"currentColor","stroke-width":"1.5","stroke-linecap":"round","stroke-linejoin":"round","d":"M 5.3 11.5 L 18.7 11.5"}],["path",{"fill":"none","stroke":"currentColor","stroke-width":"1.9","stroke-linecap":"round","stroke-linejoin":"round","d":"M 9 8.5 L 9 6.4 C 9 4.7 10.3 3.7 12 3.7 C 13.7 3.7 15 4.7 15 6.4 L 15 8.5"}]]],
  ["ico-tag","0 0 24 24",[["path",{"fill":"none","stroke":"currentColor","stroke-width":"1.9","stroke-linecap":"round","stroke-linejoin":"round","d":"M 3.8 12.2 L 11.8 4.2 C 12.3 3.7 13 3.5 13.7 3.5 L 19 3.5 C 19.8 3.5 20.5 4.2 20.5 5 L 20.5 10.3 C 20.5 11 20.3 11.7 19.8 12.2 L 11.8 20.2 C 11 21 9.7 21 8.9 20.2 L 3.8 15.1 C 3 14.3 3 13 3.8 12.2 Z"}],["circle",{"cx":"16.2","cy":"7.8","r":"1.4","fill":"currentColor"}]]],
  ["ico-alert","0 0 24 24",[["path",{"fill":"currentColor","d":"M 10.4 4.3 C 11.1 3.1 12.9 3.1 13.6 4.3 L 20.9 17.2 C 21.6 18.4 20.7 19.9 19.3 19.9 L 4.7 19.9 C 3.3 19.9 2.4 18.4 3.1 17.2 Z M 12 8.3 C 11.45 8.3 11 8.75 11 9.3 L 11 12.7 C 11 13.25 11.45 13.7 12 13.7 C 12.55 13.7 13 13.25 13 12.7 L 13 9.3 C 13 8.75 12.55 8.3 12 8.3 Z M 12 15.25 C 11.36 15.25 10.85 15.76 10.85 16.4 C 10.85 17.04 11.36 17.55 12 17.55 C 12.64 17.55 13.15 17.04 13.15 16.4 C 13.15 15.76 12.64 15.25 12 15.25 Z","fill-rule":"evenodd"}]]],
  ["ico-orders","0 0 24 24",[["path",{"fill":"none","stroke":"currentColor","stroke-width":"1.9","stroke-linecap":"round","stroke-linejoin":"round","d":"M 4 8.2 C 4 7.5 4.6 7 5.3 7 L 13.7 7 C 14.4 7 15 7.5 15 8.2 L 15 20.5 L 13.1 19 L 11.3 20.5 L 9.5 19 L 7.7 20.5 L 5.9 19 L 4 20.5 Z"}],["path",{"fill":"none","stroke":"currentColor","stroke-width":"1.6","stroke-linecap":"round","stroke-linejoin":"round","d":"M 6.8 11 L 12.2 11 M 6.8 14.5 L 11 14.5"}],["path",{"fill":"none","stroke":"currentColor","stroke-width":"1.9","stroke-linecap":"round","stroke-linejoin":"round","d":"M 8.5 7 L 8.5 4.8 C 8.5 4.1 9.1 3.5 9.8 3.5 L 18.7 3.5 C 19.4 3.5 20 4.1 20 4.8 L 20 16.5 L 15 16.5"}]]],
  ["ico-refresh","0 0 24 24",[["path",{"fill":"none","stroke":"currentColor","stroke-width":"1.9","stroke-linecap":"round","stroke-linejoin":"round","d":"M 5.76 8.4 C 7.22 5.88 10.05 4.48 12.94 4.86 C 15.83 5.24 18.2 7.32 18.95 10.14"}],["path",{"fill":"none","stroke":"currentColor","stroke-width":"1.9","stroke-linecap":"round","stroke-linejoin":"round","d":"M 16.5 8.8 L 19 10.2 L 20.2 7.5"}],["path",{"fill":"none","stroke":"currentColor","stroke-width":"1.9","stroke-linecap":"round","stroke-linejoin":"round","d":"M 18.24 15.6 C 16.78 18.12 13.95 19.52 11.06 19.14 C 8.17 18.76 5.8 16.68 5.05 13.86"}],["path",{"fill":"none","stroke":"currentColor","stroke-width":"1.9","stroke-linecap":"round","stroke-linejoin":"round","d":"M 7.5 15.2 L 5 13.8 L 3.8 16.5"}]]],
  ["ico-offline","0 0 24 24",[["path",{"fill":"none","stroke":"currentColor","stroke-width":"1.9","stroke-linecap":"round","stroke-linejoin":"round","d":"M 5.5 16 L 5.5 19.5 M 9.8 13.5 L 9.8 19.5 M 14.1 9.5 L 14.1 11.2 M 14.1 16.8 L 14.1 19.5 M 18.4 6 L 18.4 15.2 M 3.5 3.5 L 20.5 20.5"}]]],
  ["ico-info","0 0 24 24",[["path",{"fill":"none","stroke":"currentColor","stroke-width":"1.9","stroke-linecap":"round","stroke-linejoin":"round","d":"M 9.5 3.5 L 14.5 3.5 C 17.81 3.5 20.5 6.19 20.5 9.5 L 20.5 14.5 C 20.5 17.81 17.81 20.5 14.5 20.5 L 9.5 20.5 C 6.19 20.5 3.5 17.81 3.5 14.5 L 3.5 9.5 C 3.5 6.19 6.19 3.5 9.5 3.5 Z"}],["path",{"fill":"none","stroke":"currentColor","stroke-width":"1.9","stroke-linecap":"round","stroke-linejoin":"round","d":"M 12 11 L 12 16.5 M 10.5 16.5 L 13.5 16.5"}],["circle",{"cx":"12","cy":"7.7","r":"1.15","fill":"currentColor"}]]],
  ["ico-shield","0 0 24 24",[["path",{"fill":"none","stroke":"currentColor","stroke-width":"1.9","stroke-linecap":"round","stroke-linejoin":"round","d":"M 12 3.5 L 19 6.5 L 19 12.2 C 19 16.4 16 19.5 12 20.8 C 8 19.5 5 16.4 5 12.2 L 5 6.5 Z"}],["path",{"fill":"none","stroke":"currentColor","stroke-width":"1.9","stroke-linecap":"round","stroke-linejoin":"round","d":"M 9 12.2 L 11.2 14.4 L 15.5 9.8"}]]],
  ["ico-key","0 0 24 24",[["circle",{"cx":"8.5","cy":"14.5","r":"4","fill":"none","stroke":"currentColor","stroke-width":"1.9"}],["path",{"fill":"none","stroke":"currentColor","stroke-width":"1.9","stroke-linecap":"round","stroke-linejoin":"round","d":"M 11.6 11.4 L 19.5 3.5 M 16.5 6.5 L 19.5 9.5 M 14.2 8.8 L 16.6 11.2"}]]],
  ["ico-logout","0 0 24 24",[["path",{"fill":"none","stroke":"currentColor","stroke-width":"1.9","stroke-linecap":"round","stroke-linejoin":"round","d":"M 10 4.5 L 5.5 4.5 C 4.7 4.5 4 5.2 4 6 L 4 18 C 4 18.8 4.7 19.5 5.5 19.5 L 10 19.5"}],["path",{"fill":"none","stroke":"currentColor","stroke-width":"1.9","stroke-linecap":"round","stroke-linejoin":"round","d":"M 9.5 12 L 19.5 12 M 15.5 8 L 19.5 12 L 15.5 16"}]]],
  ["ico-flame","0 0 24 24",[["path",{"fill":"none","stroke":"currentColor","stroke-width":"1.9","stroke-linecap":"round","stroke-linejoin":"round","d":"M 12.5 3.2 C 15.2 6.8 18 9.2 18 13.5 C 18 17.2 15.3 20.2 12 20.2 C 8.7 20.2 6 17.2 6 13.5 C 6 11.3 7.2 9.4 8.5 8.1 C 8.6 9.9 9.5 10.9 10.6 11.1 C 10.2 8.4 10.8 5.6 12.5 3.2 Z"}]]]
];

const NEW_STICKER_SPEC = {"viewBox":"0 0 112 64","width":112,"height":64,"layers":[{"g":"sticker_lift","paths":[{"d":"M 16.84 17.99 L 94.17 7.81 C 99.1 7.16 103.62 10.63 104.27 15.56 L 106.62 33.41 L 91.98 52.48 L 22.58 61.62 C 17.65 62.26 13.13 58.8 12.48 53.87 L 9.09 28.09 C 8.44 23.16 11.91 18.64 16.84 17.99 Z","fill":"#2a1205","fill-opacity":"0.12"}]},{"g":"sticker_body","paths":[{"d":"M 14.46 15.28 L 91.79 5.1 C 96.72 4.45 101.24 7.92 101.89 12.85 L 104.24 30.69 L 89.61 49.77 L 20.21 58.9 C 15.28 59.55 10.76 56.08 10.11 51.15 L 6.71 25.38 C 6.07 20.45 9.53 15.93 14.46 15.28 Z","fill":"#ffe538"}]},{"g":"sticker_peel","paths":[{"d":"M 86.14 50.22 L 84.31 36.34 L 89.11 30.67 L 103.98 28.71 L 104.24 30.69 L 89.61 49.77 Z","fill":"#2a1205","fill-opacity":"0.14"},{"d":"M 89.61 49.77 L 88.24 39.36 C 87.77 35.8 90.27 32.53 93.83 32.06 L 104.24 30.69 Z","fill":"#f6821f"}]},{"g":"sticker_letters","paths":[{"d":"M 20.39 48.79 L 17.25 25 L 23.2 24.21 L 31.97 37.18 L 30.14 23.3 L 35.79 22.56 L 38.93 46.35 L 32.98 47.13 L 24.21 34.17 L 26.04 48.05 Z","fill":"#6d3400"},{"d":"M 42.69 45.86 L 39.56 22.06 L 54.93 20.04 L 55.56 24.8 L 45.84 26.08 L 46.47 30.83 L 54.7 29.75 L 55.3 34.31 L 47.07 35.4 L 47.72 40.35 L 57.63 39.05 L 58.26 43.81 Z","fill":"#6d3400"},{"d":"M 58.2 19.61 L 63.55 18.9 L 68.92 32.82 L 69.9 18.07 L 74.46 17.47 L 79.23 31.46 L 80.81 16.63 L 86.16 15.93 L 83.74 40.45 L 77.99 41.21 L 73.64 28.87 L 72.64 41.91 L 66.89 42.67 Z","fill":"#6d3400"}]}]};

const SPOT_SPECS = {
  "empty-tray":{"viewBox":"0 0 240 160","width":240,"height":160,"layers":[{"g":"stage_bg","paths":[{"d":"M 30 96 L 210 96 C 215.52 96 220 100.48 220 106 L 220 130 C 220 135.52 215.52 140 210 140 L 30 140 C 24.48 140 20 135.52 20 130 L 20 106 C 20 100.48 24.48 96 30 96 Z","fill":"#ecd9b8"},{"d":"M 20 134 L 220 134","fill":"none","stroke":"#6d3400","stroke-width":"2.2","stroke-linecap":"round"}]},{"g":"tray_body","paths":[{"d":"M 30 114 L 210 114 L 206 126 L 34 126 Z","fill":"#dfc59c","stroke":"#6d3400","stroke-width":"2.2","stroke-linejoin":"round"},{"d":"M 44 72 L 196 72 L 210 114 L 30 114 Z","fill":"#fff2dc","stroke":"#6d3400","stroke-width":"2.2","stroke-linejoin":"round"},{"d":"M 56 80 L 184 80 L 194 108 L 46 108 Z","fill":"#f3e2c4","stroke":"#6d3400","stroke-width":"1.8","stroke-linejoin":"round"}]},{"g":"focal_napkin","paths":[{"d":"M 136 82 L 178 82 L 186 106 L 144 106 Z","fill":"#fff2dc","stroke":"#6d3400","stroke-width":"2","stroke-linejoin":"round"},{"d":"M 152 98 L 183 98 L 186 106 L 155 106 Z","fill":"#ffe538","stroke":"#6d3400","stroke-width":"1.8","stroke-linejoin":"round"},{"d":"M 136 82 L 154 82 L 144 106 Z","fill":"#f6821f","stroke":"#6d3400","stroke-width":"1.8","stroke-linejoin":"round"}]}]},
  "empty-orders":{"viewBox":"0 0 240 160","width":240,"height":160,"layers":[{"g":"stage_bg","paths":[{"d":"M 36 22 L 204 22 C 210.63 22 216 27.37 216 34 L 216 122 C 216 128.63 210.63 134 204 134 L 36 134 C 29.37 134 24 128.63 24 122 L 24 34 C 24 27.37 29.37 22 36 22 Z","fill":"#ecd9b8"},{"d":"M 20 136 L 220 136","fill":"none","stroke":"#6d3400","stroke-width":"2.2","stroke-linecap":"round"}]},{"g":"rail_assembly","paths":[{"d":"M 39 42 L 201 42 C 203.76 42 206 44.24 206 47 L 206 55 C 206 57.76 203.76 60 201 60 L 39 60 C 36.24 60 34 57.76 34 55 L 34 47 C 34 44.24 36.24 42 39 42 Z","fill":"#fff2dc","stroke":"#6d3400","stroke-width":"2.2"},{"d":"M 56 51 L 184 51","fill":"none","stroke":"#6d3400","stroke-width":"1.8","stroke-linecap":"round"},{"d":"M 65 54 L 75 54 L 75 76 L 65 76 Z","fill":"#ffe538","stroke":"#6d3400","stroke-width":"2"},{"d":"M 56 76 L 84 76 L 84 114 L 77 109 L 70 114 L 63 109 L 56 114 Z","fill":"#fff2dc","stroke":"#6d3400","stroke-width":"1.8","stroke-dasharray":"4 4","stroke-linejoin":"round"}]},{"g":"counter_bell","paths":[{"d":"M 164 122 C 164 108 172 100 182 100 C 192 100 200 108 200 122 Z","fill":"#fff2dc","stroke":"#6d3400","stroke-width":"2.2","stroke-linejoin":"round"},{"d":"M 172.5 113.4 C 174.1 111.2 176.4 109.6 179 108.9","fill":"none","stroke":"#f6821f","stroke-width":"2","stroke-linecap":"round"},{"d":"M 160 122 L 204 122 L 204 128 L 160 128 Z","fill":"#dfc59c","stroke":"#6d3400","stroke-width":"2"}]}]},
  "offline-error":{"viewBox":"0 0 240 160","width":240,"height":160,"layers":[{"g":"stage_bg","paths":[{"d":"M 36 104 L 204 104 C 209.52 104 214 108.48 214 114 L 214 128 C 214 133.52 209.52 138 204 138 L 36 138 C 30.48 138 26 133.52 26 128 L 26 114 C 26 108.48 30.48 104 36 104 Z","fill":"#ecd9b8"},{"d":"M 20 134 L 220 134","fill":"none","stroke":"#6d3400","stroke-width":"2.2","stroke-linecap":"round"}]},{"g":"printer_body","paths":[{"d":"M 64 72 L 148 72 C 153.52 72 158 76.48 158 82 L 158 124 C 158 129.52 153.52 134 148 134 L 64 134 C 58.48 134 54 129.52 54 124 L 54 82 C 54 76.48 58.48 72 64 72 Z","fill":"#f3e2c4","stroke":"#6d3400","stroke-width":"2.2"},{"d":"M 78 76 L 78 34 L 86 42 L 94 34 L 102 42 L 110 34 L 118 42 L 126 34 L 134 42 L 134 76 Z","fill":"#fff2dc","stroke":"#6d3400","stroke-width":"2.2","stroke-linejoin":"round"}]},{"g":"broken_signal","paths":[{"d":"M 184 34 L 206 56 L 184 78 L 162 56 Z","fill":"#ffe538","stroke":"#6d3400","stroke-width":"2.2","stroke-linejoin":"round"},{"d":"M 169 41 L 199 71","fill":"none","stroke":"#f6821f","stroke-width":"3.2","stroke-linecap":"round"}]}]},
  "not-found":{"viewBox":"0 0 240 160","width":240,"height":160,"layers":[{"g":"stage_bg","paths":[{"d":"M 34 96 L 206 96 C 211.52 96 216 100.48 216 106 L 216 130 C 216 135.52 211.52 140 206 140 L 34 140 C 28.48 140 24 135.52 24 130 L 24 106 C 24 100.48 28.48 96 34 96 Z","fill":"#ecd9b8"},{"d":"M 20 140 L 220 140","fill":"none","stroke":"#6d3400","stroke-width":"2.2","stroke-linecap":"round"}]},{"g":"clamshell_lid","paths":[{"d":"M 108 30 L 132 30 L 128 22 L 112 22 Z","fill":"#f6821f","stroke":"#6d3400","stroke-width":"2","stroke-linejoin":"round"},{"d":"M 76.86 30 L 163.14 30 L 176 78 L 64 78 Z","fill":"#fff2dc","stroke":"#6d3400","stroke-width":"2.2","stroke-linejoin":"round"},{"d":"M 73.65 42 L 166.35 42 L 169.57 54 L 70.43 54 Z","fill":"#ffe538","stroke":"#6d3400","stroke-width":"1.8","stroke-linejoin":"round"}]},{"g":"clamshell_base","paths":[{"d":"M 55.96 108 L 184.04 108 L 173.65 126 L 66.35 126 Z","fill":"#f3e2c4","stroke":"#6d3400","stroke-width":"2.2","stroke-linejoin":"round"},{"d":"M 64 78 L 176 78 L 184.04 108 L 55.96 108 Z","fill":"#fff2dc","stroke":"#6d3400","stroke-width":"2.2","stroke-linejoin":"round"}]}]},
  "pickup-bag":{"viewBox":"0 0 240 160","width":240,"height":160,"layers":[{"g":"stage_bg","paths":[{"d":"M 34 102 L 206 102 C 211.52 102 216 106.48 216 112 L 216 130 C 216 135.52 211.52 140 206 140 L 34 140 C 28.48 140 24 135.52 24 130 L 24 112 C 24 106.48 28.48 102 34 102 Z","fill":"#ecd9b8"},{"d":"M 20 136 L 220 136","fill":"none","stroke":"#6d3400","stroke-width":"2.2","stroke-linecap":"round"}]},{"g":"bag_handles","paths":[{"d":"M 92 44 C 92 24 100 18 112 18 C 124 18 132 24 132 44","fill":"none","stroke":"#6d3400","stroke-width":"2.6","stroke-linecap":"round"}]},{"g":"bag_body","paths":[{"d":"M 154 56 L 176 62 L 176 128 L 154 134 Z","fill":"#dfc59c","stroke":"#6d3400","stroke-width":"2.2","stroke-linejoin":"round"},{"d":"M 70 56 L 154 56 L 154 134 L 70 134 Z","fill":"#f3e2c4","stroke":"#6d3400","stroke-width":"2.2","stroke-linejoin":"round"},{"d":"M 70 88 L 154 88 L 154 112 L 70 112 Z","fill":"#f6821f","stroke":"#6d3400","stroke-width":"2","stroke-linejoin":"round"},{"d":"M 68 44 L 156 44 L 154 62 L 70 62 Z","fill":"#fff2dc","stroke":"#6d3400","stroke-width":"2.2","stroke-linejoin":"round"}]},{"g":"focal_seal","paths":[{"d":"M 96 54 L 128 54 L 128 72 L 96 72 Z","fill":"#ffe538","stroke":"#6d3400","stroke-width":"2","stroke-linejoin":"round"}]}]},
  "delivery-dispatch":{"viewBox":"0 0 240 160","width":240,"height":160,"layers":[{"g":"stage_bg","paths":[{"d":"M 24 112 L 216 112 C 218.2 112 220 113.8 220 116 L 220 134 C 220 136.2 218.2 138 216 138 L 24 138 C 21.8 138 20 136.2 20 134 L 20 116 C 20 113.8 21.8 112 24 112 Z","fill":"#ecd9b8"},{"d":"M 20 136 L 220 136","fill":"none","stroke":"#6d3400","stroke-width":"2.2","stroke-linecap":"round"}]},{"g":"delivery_box","paths":[{"d":"M 52 54 L 144 54 L 144 122 L 52 122 Z","fill":"#fff2dc","stroke":"#6d3400","stroke-width":"2.2","stroke-linejoin":"round"},{"d":"M 52 82 L 144 82 L 144 102 L 52 102 Z","fill":"#f6821f","stroke":"#6d3400","stroke-width":"2","stroke-linejoin":"round"},{"d":"M 144 74 L 182 74 L 198 98 L 198 122 L 144 122 Z","fill":"#ffe538","stroke":"#6d3400","stroke-width":"2.2","stroke-linejoin":"round"},{"d":"M 152 82 L 176 82 L 186 96 L 152 96 Z","fill":"#fff2dc","stroke":"#6d3400","stroke-width":"1.8","stroke-linejoin":"round"}]},{"g":"wheels","paths":[{"d":"M 84 112 C 91.7 112 98 118.3 98 126 C 98 133.7 91.7 140 84 140 C 76.3 140 70 133.7 70 126 C 70 118.3 76.3 112 84 112 Z","fill":"#6d3400"},{"d":"M 84 120 C 87.3 120 90 122.7 90 126 C 90 129.3 87.3 132 84 132 C 80.7 132 78 129.3 78 126 C 78 122.7 80.7 120 84 120 Z","fill":"#fff2dc"},{"d":"M 172 112 C 179.7 112 186 118.3 186 126 C 186 133.7 179.7 140 172 140 C 164.3 140 158 133.7 158 126 C 158 118.3 164.3 112 172 112 Z","fill":"#6d3400"},{"d":"M 172 120 C 175.3 120 178 122.7 178 126 C 178 129.3 175.3 132 172 132 C 168.7 132 166 129.3 166 126 C 166 122.7 168.7 120 172 120 Z","fill":"#fff2dc"}]}]}
};

const SYMBOL_VIEWBOX = Object.fromEntries(SYMBOL_SPECS.map(([id, vb]) => [id, vb]));

function createSvgNode(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [key, val] of Object.entries(attrs)) {
    if (val !== undefined && val !== null) {
      el.setAttribute(key, String(val));
    }
  }
  return el;
}

function appendSpecNodes(parent, nodes) {
  for (const node of nodes) {
    const [tag, attrs, children] = node;
    const el = createSvgNode(tag, attrs);
    if (children) appendSpecNodes(el, children);
    parent.appendChild(el);
  }
}

function buildLayeredSvg(spec, className) {
  const svg = createSvgNode("svg", {
    class: className,
    viewBox: spec.viewBox,
    width: spec.width,
    height: spec.height,
    "aria-hidden": "true",
    focusable: "false"
  });
  for (const layer of spec.layers) {
    const group = createSvgNode("g", { "data-layer": layer.g });
    for (const pathAttrs of layer.paths) {
      group.appendChild(createSvgNode("path", pathAttrs));
    }
    svg.appendChild(group);
  }
  return svg;
}

export function ensureIconSprite() {
  if (typeof document === "undefined") return null;
  const existing = document.getElementById(SPRITE_ID);
  if (existing) return existing;
  const svg = createSvgNode("svg", {
    id: SPRITE_ID,
    class: "svg-defs",
    width: "0",
    height: "0",
    "aria-hidden": "true",
    focusable: "false"
  });
  const defs = createSvgNode("defs");
  for (const [id, viewBox, children] of SYMBOL_SPECS) {
    const symbol = createSvgNode("symbol", { id, viewBox });
    appendSpecNodes(symbol, children);
    defs.appendChild(symbol);
  }
  svg.appendChild(defs);
  const mount = document.body || document.documentElement;
  if (mount) mount.appendChild(svg);
  return svg;
}

export function createIcon(id, opts = {}) {
  ensureIconSprite();
  const { className, size, width, height, label } = opts;
  const vb = SYMBOL_VIEWBOX[id] || "0 0 24 24";
  const parts = vb.split(" ").map(Number);
  const ratio = parts[3] ? parts[2] / parts[3] : 1;
  const baseSize = size !== undefined ? size : 24;
  const w = width !== undefined ? width : Math.round(baseSize * ratio);
  const h = height !== undefined ? height : baseSize;
  const attrs = {
    class: className || "mb-icon",
    width: w,
    height: h,
    focusable: "false"
  };
  if (label) {
    attrs.role = "img";
    attrs["aria-label"] = label;
  } else {
    attrs["aria-hidden"] = "true";
  }
  const svg = createSvgNode("svg", attrs);
  svg.appendChild(createSvgNode("use", { href: `#${id}` }));
  return svg;
}

export function createNewStickerSvg(className = "mb-new-sticker") {
  return buildLayeredSvg(NEW_STICKER_SPEC, className);
}

export function createSpotIllustration(name, className = "spot-illustration") {
  const spec = SPOT_SPECS[name] || SPOT_SPECS["empty-tray"];
  return buildLayeredSvg(spec, className);
}
