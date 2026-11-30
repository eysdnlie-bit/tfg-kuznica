"""Resolve anvil item sprites from the shipped TFG 0.13.18 EMI export."""
import json
from pathlib import Path
from collections import defaultdict
import re

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "emi-data" / "0.13.18"
EMI_PREFIX = "toomanyrecipeviewers:/"
RECIPE_INPUT_SUFFIX = {"Стержень": "_from_rod", "Слиток": "_from_ingot"}
TOOL_PARTS = ("_screwdriver_tip", "_wrench_tip", "_wire_cutter_head")


def base_id(item):
    return re.split(r"[@{\[]", item, maxsplit=1)[0]


def atlas_id(item, atlas):
    if item in atlas:
        return item
    item = base_id(item)
    return item if item in atlas else None


def interaction_id(widget):
    interaction = widget.get("interaction") or {}
    if interaction.get("kind") == "list":
        entries = interaction.get("entries") or []
        index = interaction.get("featuredIndex", 0)
        if not isinstance(index, int) or not 0 <= index < len(entries):
            return None
        interaction = entries[index] or {}
    return interaction.get("id") or interaction.get("displayId")


def anvil_record(record, atlas):
    outputs = [widget for widget in record["widgets"] if widget["role"] == "output"]
    if len(outputs) != 1:
        return None
    item = interaction_id(outputs[0])
    icon = atlas_id(item, atlas) if item else None
    if not icon:
        return None

    anvil = None
    blanks = []
    for widget in record["widgets"]:
        if widget["role"] not in ("input", "catalyst"):
            continue
        item = interaction_id(widget)
        if item and (re.search(r":(?:metal|rock)/anvil/", item) or
                     item in {"tfg:vanadium_steel_anvil", "tfg:stainless_steel_anvil", "tfg:tungsten_anvil"}):
            anvil = anvil or atlas_id(item, atlas) or base_id(item)
        elif widget["role"] == "input":
            blanks.append(atlas_id(item, atlas) or base_id(item) if item else None)

    return {
        "output": icon,
        "input": blanks[0] if len(blanks) == 1 else None,
        "anvil": anvil,
        "amount": outputs[0]["interaction"].get("amount", 1),
        "emi": record["id"],
    }


def recipe_ids(recipe_id, blank):
    yield recipe_id
    if suffix := RECIPE_INPUT_SUFFIX.get(blank):
        yield recipe_id + suffix

    # IDs moved in the 0.13.18 KubeJS anvil registrations.
    # See tfc/recipes.metals.js and createdeco/recipes.js in Modpack-Modern.
    namespace, stem = recipe_id.split(":", 1)
    if not stem.startswith("anvil/"):
        return
    path = stem.removeprefix("anvil/")
    if namespace == "tfc" and path.endswith("_chain"):
        yield f"tfg:anvil/{path}"
    if namespace == "createdeco":
        yield f"tfg:anvil/createdeco_{path}"
    if namespace == "gtceu" and path.endswith(TOOL_PARTS):
        yield f"tfc:anvil/{path}"
    if namespace == "tfc" and (match := re.fullmatch(r"small_(.+)_gear", path)):
        yield f"tfc:anvil/{match[1]}_small_gear"


def output_icon_only(recipe_id, atlas):
    # An exact registered item can supply the icon even when the anvil
    # recipe itself is absent from EMI. Keep this separate from recipe data.
    namespace, path = recipe_id.split(":", 1)
    if not path.startswith("anvil/"):
        return None
    item = path.removeprefix("anvil/")
    if namespace == "createdeco":
        return atlas_id("createdeco:" + item, atlas)
    if namespace == "tfc" and item == "redstone_sheet":
        return atlas_id("gtceu:redstone_plate", atlas)
    if namespace == "tfc":
        if match := re.fullmatch(r"(.+)_small_spring", item):
            return atlas_id(f"gtceu:small_{match[1]}_spring", atlas)
        if item.endswith("_buzzsaw_blade"):
            item = item.replace("_buzzsaw_blade", "_buzz_saw_blade")
        if re.fullmatch(r".+_(?:spring|ring|bolt|screw|buzz_saw_blade|gear|rod|nugget)", item):
            return atlas_id("gtceu:" + item, atlas)
    return None


def build_index():
    atlas = json.loads((DATA / "icons/index.json").read_text())["items"]
    code = (ROOT / "assets/forge/recipes.js").read_text(encoding="utf-8")
    database = json.loads(code.removeprefix("const forgeCatalogData = ").strip().removesuffix(";"))["rows"]
    exported = {}
    for shard in sorted((DATA / "shards").glob("*.json")):
        for path, record in json.loads(shard.read_text()).items():
            if not path.startswith("recipes/") or record.get("category") != "tfc:anvil":
                continue
            source_id = record["id"]
            recipe_id = source_id[len(EMI_PREFIX):].replace("/", ":", 1) if source_id.startswith(EMI_PREFIX) else source_id
            if entry := anvil_record(record, atlas):
                exported[recipe_id] = entry

    matched, icons = {}, {}
    aliases = 0
    for recipe_id, _, _, _, _, blank, _ in database:
        for candidate in recipe_ids(recipe_id, blank):
            if candidate in exported:
                matched[recipe_id] = exported[candidate]
                aliases += candidate != recipe_id
                break
        else:
            if icon := output_icon_only(recipe_id, atlas):
                icons[recipe_id] = icon
    if not matched:
        raise RuntimeError("No forge recipes matched")

    def item_type(row):
        return row[1], row[4], row[0].split(":", 1)[0]

    # The fallback illustrates the type only. It must never be used to
    # resolve a recipe, material, or quantity.
    exact_icons = {**icons, **{recipe_id: entry["output"] for recipe_id, entry in matched.items()}}
    by_type = defaultdict(list)
    for row in database:
        if row[0] in exact_icons:
            by_type[item_type(row)].append(exact_icons[row[0]])
    references = {
        row[0]: by_type[item_type(row)][0]
        for row in database
        if row[0] not in exact_icons and by_type[item_type(row)]
    }
    return {
        "schema": 4, "version": "0.13.18", "matched": len(matched),
        "total": len(database), "aliases": aliases, "recipes": matched, "itemIcons": icons, "typeIcons": references,
    }


if __name__ == "__main__":
    index = build_index()
    (DATA / "forge-icons.json").write_text(json.dumps(index, ensure_ascii=False, separators=(",", ":")) + "\n")
    print(f"Matched {index['matched']}/{index['total']} anvil recipes and {len(index['itemIcons'])} additional item icons")
