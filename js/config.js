// 記録先の設定
// スプレッドシートの Apps Script を「ウェブアプリ」としてデプロイしたときのURLを入れます。
// 例: 'https://script.google.com/macros/s/XXXXXXXX/exec'
// 空のままなら、学籍番号ログインは出さず、このブラウザの中にだけ保存します。
export const SHEET_API = 'https://script.google.com/macros/s/AKfycbzqArOvsKO_-BVtXRcpCQDbUPrdh0QrUr_SzeJ5qkS61cf68yjAGH3IBHm_sgzwm4lxyw/exec';

// 学籍番号の形（英数字とハイフン、4〜16文字）。学校の形式に合わせて変えてOK
export const STUDENT_ID_PATTERN = /^[A-Za-z0-9-]{4,16}$/;
