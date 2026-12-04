# ふりかえり「発表のいろ」設計メモ

設計ドキュメント（全文・図・式）: https://claude.ai/artifact/6SG5Cdjyx5YRRQRoafELJv

## 決めたこと
- 分類はプルチックの8基本感情（喜び・信頼・恐れ・驚き・悲しみ・嫌悪・怒り・期待）。エクマンの6分類はすべて含まれる。
- 点数は画面に出さない。出すのは「色の広がり」「方向」「ことば」だけ。
- 基準は他人ではなく本人の「いつも」（特徴量の z 値。いつもの値は発表ごとに指数移動平均 α=0.2 で更新）。
- 色：色合い＝プルチックの輪、明るさ・鮮やかさ＝Valdez & Mehrabian (1994) の式を逆算。隣どうしの明るさを交互にして、色の見え方が違う人にも境目がわかるようにした（D型の隣接最小 ΔE 4.5→9.9）。
- 描き方：方向の核（κ=3.6）で隣どうしだけがまざる。根もとが濃く、強さに比例した長さで外へうすれる。OKLab でまぜる。
- 色だけに頼らない：方向（固定の角度とラベル）・明るさ・点線と針・ことば。
- 「感じた気持ち（点線）」と「外から見えていた様子（塗り）」を重ねて、ずれをやさしいことばで返す。
- キャラは発表の回数と、出会った色の方向の数で育つ（しずくアルバム）。うまさや順位では育たない。
- 保存するのは8方向の結果と、えらんだ気持ちだけ。音声・映像・話した言葉は残さない。

## 実装の場所
- `js/emotion-color.js`：計算（特徴のまとめ、z 値、8方向、色の場、ことば）
- `js/reflection.js`：発表中の記録、気持ちボタン、ふりかえり画面、しずくアルバム
- `js/app.js`：記録の呼び出し、終了時にふりかえり画面へ
- `js/voice.js`：平均音量（volumeDb）を追加

## 仮の値（練習発表のデータで置きかえる）
- `DEFAULT_BASELINE`（初回の基準）と `DEFAULT_WEIGHTS`（どの数値がどの方向に効くか）は、向き（+/-）だけ文献に沿った仮の値。
- 声の高さ（ピッチ）の抑揚・震えはまだ測っていない。入れると喜び／恐れの見分けがよくなる見込み。

## 主な文献
- Plutchik, R. (2001). The Nature of Emotions. American Scientist, 89(4), 344–350.
- Ekman, P. (1992). An argument for basic emotions. Cognition and Emotion, 6(3–4), 169–200.
- Valdez, P., & Mehrabian, A. (1994). Effects of color on emotions. J Exp Psychol Gen, 123(4), 394–409.
- Wilms, L., & Oberfeld, D. (2018). Color and emotion: effects of hue, saturation, and brightness. Psychological Research, 82, 896–914.
- Jonauskaite, D., et al. (2020). Universal patterns in color-emotion associations… Psychological Science, 31(10), 1245–1260.
- Juslin, P. N., & Laukka, P. (2003). Communication of emotions in vocal expression and music performance. Psychological Bulletin, 129(5), 770–814.
- Rubin, M., et al. (2020). Avoidance of social threat: evidence from eye movements during a public speaking challenge.
- Measuring Public Speaking Anxiety: Self-report, behavioral, and physiological (2022). Behavior Modification, 46(4), 782–798.
- Okabe, M., & Ito, K. (2008). Color Universal Design (CUD).
