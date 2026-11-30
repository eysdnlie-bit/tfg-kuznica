#!/usr/bin/env python3
"""Build the static quest book from the pinned TFG Modern Git tree."""
import argparse
from collections import Counter
import hashlib
import json
from pathlib import Path
import re
import sys
import urllib.request

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).with_name("progression")))
from snbt import loads

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "assets/progression/data"
VERSION = "0.13.18"
COMMIT = "a51824514af63ada07fcfd162ef85b3b9840c103"
REPO = "TerraFirmaGreg-Team/Modpack-Modern"
SOURCE = f"https://raw.githubusercontent.com/{REPO}/{COMMIT}/"
QUESTS = "config/ftbquests/quests/"
TFG = "kubejs/assets/tfg/"
LANG = re.compile(r"\{([a-z0-9_]+(?:\.[a-z0-9_-]+)+)\}", re.I)
FORMAT = re.compile(r"[§&][0-9a-fk-or]", re.I)
SUPPORTED_TASKS = {"item", "checkmark", "observation", "dimension", "kill", "biome", "gamestage"}
KNOWN_SHAPES = {"square", "circle", "heart", "hexagon", "diamond", "octagon", "gear", "none", "rsquare"}


def load_json(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def dump(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")


def fetch(url):
    with urllib.request.urlopen(url, timeout=30) as response:
        return response.read()


def source_files(cache, offline):
    tree_file = cache / "tree.json"
    if not offline and not tree_file.exists():
        tree_file.parent.mkdir(parents=True, exist_ok=True)
        tree_file.write_bytes(fetch(f"https://api.github.com/repos/{REPO}/git/trees/{COMMIT}?recursive=1"))
    tree = load_json(tree_file)
    if tree.get("sha") != COMMIT or tree.get("truncated"):
        raise ValueError("Expected the complete pinned Git tree")
    entries = {}
    base = cache / "pack"
    for row in tree["tree"]:
        path = row["path"]
        if row["type"] != "blob" or not (
            path.startswith(QUESTS) or path.startswith((TFG+"lang/ru_ru/quests/", TFG+"lang/en_us/quests/"))
            or path in ("LICENSE", "kubejs/server_scripts/tfg/events.quests.js")
            or path.startswith("kubejs/server_scripts/ftb_quests/")
            or path.startswith(TFG+"textures/quests/")
            or path in (TFG+"textures/gui/tfg_logo_title_4181x688_with_shadow.png",TFG+"textures/item/terra_firma_greg.png")
        ):
            continue
        file = base / path
        if not file.exists() and not offline:
            file.parent.mkdir(parents=True, exist_ok=True)
            file.write_bytes(fetch(SOURCE + path))
        data = file.read_bytes()
        if hashlib.sha1(f"blob {len(data)}\0".encode() + data).hexdigest() != row["sha"]:
            raise ValueError(f"{path} differs from pinned Git blob")
        entries[path] = row["sha"]
    return base, entries


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("cache", type=Path)
    parser.add_argument("--offline", action="store_true", help="use a previously populated source cache")
    arguments = parser.parse_args()
    base, hashes = source_files(arguments.cache, arguments.offline)
    official_license = (base / "LICENSE").read_text()
    if "GNU LESSER GENERAL PUBLIC LICENSE" not in official_license:
        raise ValueError("Unexpected upstream license")
    (OUT.parent / "UPSTREAM-LGPL-3.txt").write_text(official_license)
    atlas = load_json(ROOT / "emi-data/0.13.18/icons/index.json")["items"]
    labels = [{row["id"]: row["label"] for row in load_json(ROOT / f"emi-data/0.13.18/items-lang/{lang}.json")["items"]}
              for lang in ("ru_ru", "en_us")]
    loc = [{key:value for path in sorted((base / TFG / "lang" / lang / "quests").glob("*.json"))
            for key, value in load_json(path).items()} for lang in ("ru_ru", "en_us")]
    game_lang=[load_json(ROOT / f"emi-data/0.13.18/lang/{lang}.json") for lang in ("ru_ru", "en_us")]
    absent_ru, absent_all, used_ru, fallback_game = set(), set(), set(), set()
    tag_cache={}
    def first_tag_sprite(id):
        if id not in tag_cache:
            mod,tag=id.split(":",1)
            key=f"tags/{mod}/items/{tag}.json"
            number=2166136261
            for byte in key.encode():
                number=((number^byte)*16777619)&0xffffffff
            shard=ROOT/"emi-data/0.13.18/shards"/f"{number&1023:04x}.json"
            entry=load_json(shard).get(key,{}) if shard.exists() else {}
            candidates=[value if isinstance(value,str) else value.get("id","") for value in entry.get("values",[])]
            tag_cache[id]=next((candidate for candidate in candidates if candidate in atlas),"")
        return tag_cache[id]

    def filter_sprite(tasks):
        for task in tasks:
            expr=task["filter"]
            operators=re.findall(r"([a-z_]+)\(",expr)
            if set(operators)-{"item","item_tag","or"}:
                continue
            for op,id in re.findall(r"(item|item_tag)\(([a-z0-9_]+:[a-z0-9_./-]+)\)",expr):
                if op=="item" and id in atlas:
                    return id
                if op=="item_tag" and (sprite:=first_tag_sprite(id)):
                    return sprite
        return ""

    def translated(text, lang):
        if not isinstance(text, str):
            return ""
        def replace(m):
            key = m[1]
            if key not in loc[0]:
                absent_ru.add(key)
            else:
                used_ru.add(key)
            localized=loc[lang].get(key) or game_lang[lang].get(key) or loc[1-lang].get(key) or game_lang[1-lang].get(key)
            if any(key in language for language in game_lang) and key not in loc[0]:
                fallback_game.add(key)
            if not isinstance(localized,str):
                absent_all.add(key)
                return ""
            return localized
        return LANG.sub(replace,text)

    def item_id(value):
        if isinstance(value, dict):
            value = value.get("id")
        return value if isinstance(value,str) and ":" in value else ""

    def process_item(entry):
        item = item_id(entry.get("item"))
        item_data = entry.get("item")
        tag = item_data.get("tag", {}) if isinstance(item_data,dict) else {}
        filters = tag.get("ftbfiltersystem:filter","") if isinstance(tag,dict) else ""
        required = entry.get("count", entry.get("value",1))
        if not isinstance(required,int) or required<1:
            required = 1
        return dict(entry, itemId=item, required=required, filter=filters,
                    label=translated(entry.get("title"),0), en=translated(entry.get("title"),1))

    defaults=loads((base/QUESTS/"data.snbt").read_text())
    groups=loads((base/QUESTS/"chapter_groups.snbt").read_text())["chapter_groups"]
    groups=[dict(group,label=translated(group["title"],0),en=translated(group["title"],1)) for group in groups]
    ranks={group["id"]:i for i,group in enumerate(groups,1)}
    chapters=sorted((loads(path.read_text()) for path in (base/QUESTS/"chapters").glob("*.snbt")),
                    key=lambda chapter:(ranks.get(chapter["group"],0),chapter["order_index"]))
    quests={}
    layouts={}
    descriptions={}
    source_names={}
    nodes_by_chapter={}
    task_types=Counter()
    shapes=Counter()
    decorations=Counter()
    image_refs=set()

    for chapter in chapters:
        name=chapter["filename"]
        layout=[]
        details={}
        nodes_by_chapter[name]=layout
        for quest in chapter["quests"]:
            id=quest["id"]
            if id in quests:
                raise ValueError(f"Duplicate quest: {id}")
            tasks=[process_item(task) for task in quest.get("tasks",[])]
            rewards=[process_item(reward) for reward in quest.get("rewards",[])]
            task_types.update(task["type"] for task in tasks)
            icon=item_id(quest.get("icon")) or next((item_id(task.get("icon")) or task["itemId"] for task in tasks), "") or next((r["itemId"] for r in rewards),"")
            titles=[translated(quest.get("title"),lang) for lang in (0,1)]
            for lang in (0,1):
                titles[lang]=titles[lang] or next((task["label" if lang==0 else "en"] for task in tasks if task["label" if lang==0 else "en"]), "") or labels[lang].get(icon,"")
            flags={k:quest[k] for k in ("hide_until_deps_complete","hide_until_deps_visible","invisible","hide_details_until_startable",
                   "hide_text_until_complete","hide_dependency_lines","hide_dependent_lines","can_repeat","ignore_reward_blocking") if k in quest}
            quests[id]={"id":id,"chapter":name,"title":titles[0] or titles[1] or "Квест "+id,"en":titles[1],
                        "icon":icon,"displayIcon":filter_sprite(tasks) if icon=="ftbfiltersystem:smart_filter" else "",
                        "deps":quest.get("dependencies",[]),"mode":quest.get("dependency_requirement","all_completed"),
                        "min":quest.get("min_required_dependencies",0),"progression":quest.get("progression_mode",defaults["progression_mode"]),
                        "optional":bool(quest.get("optional")),"flags":flags,
                        "tasks":[{k:task[k] for k in ("id","type","itemId","required","filter","label","en","optional_task","consume_items","match_nbt","weak_nbt_match","only_from_crafting") if k in task} for task in tasks]}
            texts=[[translated(line,lang) for line in quest.get("description",[])] for lang in (0,1)]
            for localized in texts:
                for line in localized:
                    image_refs.update(re.findall(r"\{image:([a-z0-9_:/.\-]+)",line))
            details[id]=dict(quest, localized=texts[0], english=texts[1],
                             subtitleText=translated(quest.get("subtitle"),0),tasks=tasks,rewards=rewards)
            descriptions[id]=[" ".join(FORMAT.sub("",line) for line in text) for text in texts]
            source_names[id]=quest.get("title","")
            shape=quest.get("shape") or chapter["default_quest_shape"] or defaults["default_quest_shape"]
            shapes[shape]+=1
            layout.append({"id":id,"quest":id,"x":quest["x"],"y":quest["y"],"size":quest.get("size",1),
                           "shape":shape,"icon":icon,"iconScale":quest.get("icon_scale",1)})
        for link in chapter["quest_links"]:
            layout.append({"id":link["id"],"quest":link["linked_quest"],"x":link["x"],"y":link["y"],
                           "size":link.get("size"),"shape":link.get("shape"),"icon":item_id(link.get("icon")),"link":True})
        images=chapter.get("images",[])
        decorations.update(image["image"] for image in images)
        dump(OUT/"chapters"/(name+".json"), {"id":name,"nodes":layout,"details":details,"images":images,
                                              "defaultHideLines":chapter["default_hide_dependency_lines"],
                                              "defaultShape":chapter["default_quest_shape"] or defaults["default_quest_shape"],
                                              "sourceLinks":chapter["quest_links"]})
        layouts[name]={"id":name,"gameId":chapter["id"],"group":chapter["group"],"order":chapter["order_index"],
                       "title":translated(chapter["title"],0) or name,"en":translated(chapter["title"],1),
                       "subtitle":[translated(line,0) for line in chapter.get("subtitle",[])],
                       "icon":item_id(chapter.get("icon")),"focus":chapter.get("autofocus_id"),
                       "quests":len(chapter["quests"]),"links":len(chapter["quest_links"])}
    unresolved=sorted({d for q in quests.values() for d in q["deps"] if d not in quests})
    missing_links=sorted({n["quest"] for layout in nodes_by_chapter.values() for n in layout if n["quest"] not in quests})
    if shapes.keys()-KNOWN_SHAPES:
        raise ValueError(f"Unknown shapes: {shapes.keys()-KNOWN_SHAPES}")
    link_count=sum(chapter["links"] for chapter in layouts.values())
    distinct_tiles=[n["id"] for nodes in nodes_by_chapter.values() for n in nodes]
    if len(distinct_tiles)!=len(set(distinct_tiles)):
        raise ValueError("Duplicate map node")
    from PIL import Image
    image_sources={}
    for ref in sorted(image_refs|decorations.keys()):
        if not ref.startswith("tfg:textures/"):
            continue
        source=TFG+ref.split(":",1)[1]
        if source not in hashes:
            continue
        name=Path(source).stem+".webp"
        destination=OUT/"images"/name
        destination.parent.mkdir(exist_ok=True)
        with Image.open(base/source) as image:
            image.thumbnail((1280,920),Image.Resampling.LANCZOS)
            image.save(destination,format="WEBP",quality=86,method=5)
        image_sources[ref]="images/"+name
    icon_source=base/TFG/"textures/item/terra_firma_greg.png"
    with Image.open(icon_source) as icon:
        size=icon.width
        icon.crop((0,0,size,size)).save(OUT/"images"/"tfg_book_icon.webp",format="WEBP",lossless=True)
    item_sprites={"tfg:terra_firma_greg":"images/tfg_book_icon.webp"}
    dump(OUT/"book.json", {"version":VERSION,"commit":COMMIT,"mod":"2001.4.22","defaults":defaults,
                          "groups":groups,"chapters":list(layouts.values()),"quests":quests,"images":image_sources,"itemSprites":item_sprites})
    dump(OUT/"search.json",descriptions)
    audit={
        "version":VERSION,"commit":COMMIT,"mod":"FTB Quests Forge 2001.4.22",
        "originalChapters":len(chapters),"importedChapters":len(layouts),"quests":len(quests),
        "dependencies":sum(len(q["deps"]) for q in quests.values()),"questLinks":link_count,
        "crossChapterLinks":sum(quests.get(n["quest"],{}).get("chapter")!=chapter for chapter,nodes in nodes_by_chapter.items() for n in nodes if n.get("link")),
        "unresolved":unresolved,"brokenQuestLinks":missing_links,"taskTypes":task_types,"unsupportedTasks":sorted(task_types.keys()-SUPPORTED_TASKS),
        "iconCoverage":{"existingAtlas":sum(1 for q in quests.values() if q["icon"] in atlas),
                        "originalItemId":sum(1 for q in quests.values() if q["icon"]),
                        "bundledExactSprites":sum(1 for q in quests.values() if q["icon"] in item_sprites),
                        "representativeItemSprites":sum(1 for q in quests.values() if q["displayIcon"]),"total":len(quests)},
        "translation":{"ruKeys":len(used_ru),"missingRussian":sorted(absent_ru),"gameLanguageFallbackKeys":sorted(fallback_game),"missingBoth":sorted(absent_all)},
        "shapes":shapes,"decorationRefs":decorations,"bundledImageRefs":sorted(image_sources),
        "externalImageRefs":sorted((image_refs|decorations.keys())-image_sources.keys()),
        "layoutSha256":{name:hashlib.sha256(json.dumps(nodes,sort_keys=True).encode()).hexdigest() for name,nodes in nodes_by_chapter.items()},
        "sourceGitBlobs":hashes
    }
    dump(ROOT/"docs/progression-import-audit.json",audit)
    print(json.dumps({key:audit[key] for key in ("importedChapters","quests","dependencies","questLinks","crossChapterLinks","unresolved","brokenQuestLinks","iconCoverage")}, ensure_ascii=False))


if __name__=="__main__":
    main()
