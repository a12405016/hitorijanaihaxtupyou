Matie / Mei Live2D

1. Extract the entire ZIP.
2. Double-click start.bat and keep the terminal window open.
3. The character defaults to Live2D Mei. The setup screen reports loading errors.
4. Load a PDF, then start presenting. Mei moves to the presenter character area.

Automatic behavior:
- Irregular, gentle blinking and occasional brief glances.
- One-shot hello at presentation start; happy when encouragement appears.
- The setup buttons preview hello, happy and surprised.
- Select the image option to use an uploaded image instead.

The supplied original model and motion projects are unchanged.
Only the packaged motion JSON copies use Loop=false for one-shot playback.
Model, textures and motion data are local. Live2D Core, PixiJS and the Live2D
display adapter are loaded over HTTPS, so an internet connection is required.
The compatible Web copy uses a Cubism 5.0 MOC and a 4096px texture.
Cubism warned that newer blend modes are not supported in this export;
some highlight/compositing effects may therefore differ from the original.

Validation: JavaScript syntax, asset references, DOM references, one-shot motion
settings and simulated blink/gaze behavior checked. Actual WebGL rendering in
the user's browser remains to be verified.


タッチ操作の追加：
キャラクターをクリック／タップすると、あいさつ・たのしい・おどろきからランダムで反応します。
リアクション中・表情復帰中と、復帰後2秒間は追加のタッチ反応を受け付けません。
タイトル画面ではキャラクター周辺をドラッグすると目で追い、離すと通常の目線に戻ります。
発表中の左上への目線、吹き出し中の正面への目線は従来どおりです。
