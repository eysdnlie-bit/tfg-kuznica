"""Pack quest sprites from the site's existing atlases and normalize the search index."""
import json
from pathlib import Path
import re
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
BOOK = ROOT / "assets/progression/data"
EMI = ROOT / "emi-data/0.13.18"
ATLAS = EMI / "icons"


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def write(path, data):
    path.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")


def norm(*parts):
    return re.sub(r"[&§][0-9a-fk-or]", "", " ".join(str(part or "") for part in parts), flags=re.I).lower().replace("ё", "е").strip()


def main():
    book = read(BOOK / "book.json")
    text = read(BOOK / "search.json")
    atlas = read(ATLAS / "index.json")
    extra = json.loads((ROOT / "assets/craft-plan/icons.js").read_text().split("=", 1)[1].strip().rstrip(";"))
    translations = json.loads((ROOT / "assets/localization/data.js").read_text().split("=", 1)[1].strip().rstrip(";"))
    ru, en = [{row["id"]: row["label"] for row in read(EMI / "items-lang" / (locale + ".json"))["items"]}
              for locale in ("ru_ru", "en_us")]
    by_id, search, labels = {}, {}, {}
    candidates = {}
    file = BOOK / "sprites"
    file.mkdir(exist_ok=True)

    def label(id):
        return translations["ids"].get(id) or ru.get(id) or en.get(id) or id

    def append(id):
        if not id:
            return
        base = re.split(r"[@{\[]", id, 1)[0]
        labels[id] = label(id)
        if id in book.get("itemSprites", {}):
            by_id[id] = [book["itemSprites"][id]]
        elif base in extra["items"]:
            candidates[id] = ("extra", extra["items"][base])
        elif cell := atlas["items"].get(id) or atlas["items"].get(base):
            candidates[id] = (cell["page"], (cell["x"], cell["y"]))

    def item_search(id):
        append(id)
        return norm(id,label(id),ru.get(id),en.get(id),translations["enIds"].get(id))

    chapters = {row["id"]: row for row in book["chapters"]}
    # Put map icons from the same chapter next to each other on disk.
    for chapter in chapters.values():
        append(chapter["icon"])
        for node in read(BOOK / "chapters" / (chapter["id"] + ".json"))["nodes"]:
            quest = book["quests"][node["quest"]]
            append(node["icon"] or quest["icon"])
            append(quest["displayIcon"])
    for q in book["quests"].values():
        ch = chapters[q["chapter"]]
        title, names = norm(q["title"]), norm(q["id"], q["title"], q["en"], ch["title"], ch["en"])
        tasks = [norm(t["label"],t["en"],t["filter"],item_search(t["itemId"]),
                      *(item_search(r) for r in re.findall(r"item(?:_tag)?\(([a-z0-9_.-]+:[a-z0-9_./-]+)\)",t["filter"])))
                 for t in q["tasks"]]
        search[q["id"]] = [title,names,norm(q["icon"],*tasks)]
    for chapter in chapters:
        for quest in read(BOOK / "chapters" / (chapter + ".json"))["details"].values():
            for reward in quest["rewards"]:
                append(reward["itemId"])

    sources = {}
    pages = []
    cells = {}
    for value in dict.fromkeys((page,tuple(xy)) for page,xy in candidates.values()):
        index = len(cells)
        page, (x,y) = value
        if page not in sources:
            path = ROOT / "assets/craft-plan/icons.webp" if page == "extra" else ATLAS / atlas["pages"][page]["file"]
            sources[page] = Image.open(path).convert("RGBA")
        if index % 128 == 0:
            pages.append(Image.new("RGBA",(512,256)))
        row, col = divmod(index % 128,16)
        pages[-1].paste(sources[page].crop((x,y,x+32,y+32)),(col*32,row*32))
        cells[value] = [f"sprites/{len(pages)-1}.webp",col*32,row*32]
    for id,(page,xy) in candidates.items():
        by_id[id] = cells[(page,tuple(xy))]
    for i,bitmap in enumerate(pages):
        bitmap.save(file / f"{i}.webp",format="WEBP",lossless=True,method=5)
    write(BOOK / "sprite-index.json", {"items":by_id,"labels":labels,"pages":[f"sprites/{i}.webp" for i in range(len(pages))]})
    write(BOOK / "search-index.json",search)
    write(BOOK / "description-index.json",{id:norm(*desc) for id,desc in text.items()})
    print(f"{len(by_id)} sprite identifiers on {len(pages)} pages; {len(search)} search rows")


if __name__ == "__main__":
    main()
