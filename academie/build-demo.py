# À lancer après chaque modification de demo-page.html
import json, os
d = os.path.dirname(os.path.abspath(__file__))
h = open(os.path.join(d, "demo-page.html"), encoding="utf-8").read()
open(os.path.join(d, "api", "_demo-page.js"), "w", encoding="utf-8").write("// Généré depuis academie/demo-page.html : python3 academie/build-demo.py\nmodule.exports = " + json.dumps(h, ensure_ascii=False) + ";\n")
