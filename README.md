# 2026 台灣 22 縣市長即時開票系統

直連**中央選舉委員會（CEC）官方計票伺服器** (`https://vote.cec.gov.tw/2026-local/`) 的全端即時開票看板系統，主打**極速推播**、**數學勾稽防錯**與**全台 22 縣市 / 368 行政區鑽取分析**。

## 核心特色

- **最快速（ETag 條件輪詢 + WebSocket 毫秒級推播）**
  - 後端每 5 秒以 16 路併發 + HTTP `If-None-Match` (ETag) 條件請求輪詢中選會 22 縣市 `TC`（候選人得票數）與 `SC`（選舉概況）共 44 份官方檔案；未更新時回傳 `304 Not Modified`（整輪耗時約 ~250ms），一旦中選會發布新票數立即解析並透過 WebSocket 推播至所有瀏覽器。
  - 點入任一縣市時，僅對正在監看的縣市即時輪詢其所屬全部行政區（最高如高雄市 38 區），兼顧極速與零浪費。
- **最正確（三層資料驗證與防回退保護）**
  - **100% 官方資料來源**：票數與投票所進度直接解析自中選會，絕不推估或偽造。
  - **反 CDN 舊節點回退保護 (`ANTI_ROLLBACK`)**：若上游 CDN 邊緣節點回傳比本機已驗證快照更舊的投票所數或總票數，自動攔截並寫入稽核紀錄。
  - **雙表數學勾稽 (`TC === SC`) + SHA-256 指紋**：即時比對 `TC` 候選人得票總和與 `SC` 有效票數、確認 `有效票 + 無效票 === 總投票數`、驗算得票率加總，並為每份快照產生 SHA-256 資料指紋。
- **零外部相依高可靠單機架構**
  - 使用 Node.js 22 內建 `node:sqlite`（開啟 `WAL` 模式）持久化每筆官方歷史快照，斷網仍可查閱已驗證資料，並自動繪製各縣市即時得票趨勢折線圖。
  - 內建官方 22 縣市 GeoJSON 互動式 SVG 台灣地圖（含連江、金門、澎湖離島插框），以及一鍵匯出官方 CSV / JSON。

## 一鍵部署公開網址（分享給朋友即時看票）

本專案已內建 [Dockerfile](Dockerfile) 與 [render.yaml](render.yaml)（新加坡機房、直連台灣中選會最低延遲、原生支援 HTTPS + WebSocket）：

- **方法 1｜Render 免費一鍵部署（最快約 2 分鐘，手機可直接操作）**  
  直接點擊 👉 [一鍵部署到 Render](https://render.com/deploy?repo=https://github.com/w456321007-code/Vote-)  
  使用 GitHub 登入 → 點選 **Apply** → 等待建置完成即可取得公開 `https://taiwan-2026-vote-live.onrender.com` 網址分享給朋友。
- **方法 2｜Zeabur（繁體中文介面）**  
  前往 https://zeabur.com 使用 GitHub 登入 → 建立專案 → 選擇 `w456321007-code/Vote-` → 自動依 `Dockerfile` 部署 → 在「網路 (Networking)」產生免費 `.zeabur.app` 公開網域即可分享。

## 本機快速啟動

需求：**Node.js 22+**

```bash
# 1. 安裝前後端相依套件
npm run install:all

# 2. 開發模式一鍵啟動（後端 :3001 + 前端 Vite :5173）
npm run dev

# 3. 正式單一埠部署模式（編譯前端並由 :3001 統一提供服務）
npm run build
npm start
```

## API 端點

| 方法與路徑 | 說明 |
| --- | --- |
| `GET /api/snapshot` | 取得全台 22 縣市最新驗證快照、政黨席次統計與遙測狀態 |
| `GET /api/city/:code/detail` | 取得指定縣市詳細候選人、歷史趨勢與各行政區即時開票明細 |
| `GET /api/map` | 取得官方 22 縣市 GeoJSON 圖資 |
| `GET /api/audit` | 取得 22 縣市雙表數學勾稽矩陣與系統事件紀錄 |
| `POST /api/sync` | 略過 ETag 強制立即全量同步中選會資料 |
| `GET /api/export/csv` / `json` | 下載附帶 SHA-256 指紋與校驗狀態的官方開票快照 |
| `WS /ws` | 即時推播連線（支援 `watch_city` 訂閱行政區與 `ping` 延遲量測） |
