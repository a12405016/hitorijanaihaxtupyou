// 記録先の設定
// スプレッドシートの Apps Script を「ウェブアプリ」としてデプロイしたときのURLを入れます。
// 例: 'https://script.google.com/macros/s/XXXXXXXX/exec'
// 空のままなら、学籍番号ログインは出さず、このブラウザの中にだけ保存します。
export const SHEET_API = 'https://script.google.com/macros/s/AKfycbzqArOvsKO_-BVtXRcpCQDbUPrdh0QrUr_SzeJ5qkS61cf68yjAGH3IBHm_sgzwm4lxyw/exec';

// 学籍番号の形（英数字とハイフン、4〜16文字）。学校の形式に合わせて変えてOK
export const STUDENT_ID_PATTERN = /^[A-Za-z0-9-]{4,16}$/;

// テスト用：true のあいだは、ふりかえりのたびに「もう、メイちゃんがいなくても大丈夫？」を出す
// （本番は false。false なら、5回以上発表して最近の様子が落ちついているときだけ聞きます）
export const TEST_ALWAYS_ASK_GRADUATION = true;

// 発表の不安と声かけについてのアンケート（Googleフォーム・匿名）
// 準備画面の上（ログイン中の表示のところ）に「アンケートに答える」が出ます。空にすると出しません。
export const SURVEY_URL = 'https://docs.google.com/forms/d/e/1FAIpQLSeaTTpT1ok9kKPjIloGhcd5wIMvmiL3xxHMMktr3Uq4al_RYQ/viewform';
