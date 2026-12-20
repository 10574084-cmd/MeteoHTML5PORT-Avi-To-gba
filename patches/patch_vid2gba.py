from pathlib import Path
import sys

root = Path(sys.argv[1])

def replace_once(path: str, old: str, new: str) -> None:
    file = root / path
    source = file.read_text(encoding="utf-8")
    count = source.count(old)
    if count != 1:
        raise SystemExit(f"{path}: expected one match, found {count}")
    file.write_text(source.replace(old, new, 1), encoding="utf-8")

replace_once(
    "player/main.c",
    """    reset_keys();
    for (;;) {
        vblank_wait();
        if (keys_pressed() & KEY_START)
            return;
    }""",
    """    for (int i = 0; i < 90; i++)
        vblank_wait();"""
)

replace_once(
    "player/main.c",
    """static int subs_on = 1;
static int fill_mode = 0;""",
    """static int subs_on = 1;
static int fill_mode = 0;

static int ask_replay(void)
{
    const u8 items[3] = {9, 7, 8};
    int selected = 1;
    reset_keys();
    for (;;) {
        menu_show(items, 3, selected);
        vblank_wait();
        u16 k = keys_pressed();
        if (k & (KEY_UP | KEY_DOWN))
            selected = selected == 1 ? 2 : 1;
        if (k & (KEY_A | KEY_START | KEY_B)) {
            menu_hide();
            return selected == 1 && !(k & KEY_B);
        }
    }
}"""
)

replace_once(
    "player/main.c",
    """    if (box->video_count <= 1) {
        video_stream(&movie, 0);
        for (;;) {
            show_title();
            while (play(&movie, 1) == 1)
                ;
        }
    }""",
    """    if (box->video_count <= 1) {
        video_stream(&movie, 0);
        show_title();
        for (;;) {
            int result = play(&movie, 1);
            while (result == 1)
                result = play(&movie, 1);
            if (result == 0 && !ask_replay()) {
                show_title();
                for (;;)
                    vblank_wait();
            }
        }
    }"""
)

replace_once(
    "core/src/menu.rs",
    'pub const LABELS: [&str; 7] = ["Resume", "Subtitles: On", "Subtitles: Off", "Picture: Original", "Picture: Fill", "Restart", "Main menu"];',
    'pub const LABELS: [&str; 10] = ["Resume", "Subtitles: On", "Subtitles: Off", "Picture: Original", "Picture: Fill", "Restart", "Main menu", "YES - REPLAY", "NO - EXIT", "PLAY AGAIN?"];'
)
replace_once("core/src/menu.rs", "pub const TILE_COUNT: u32 = 140;", "pub const TILE_COUNT: u32 = 200;")
replace_once(
    "core/src/menu.rs",
    "assert_eq!(data().len(), 64 + 7 * 20 * 32);",
    "assert_eq!(data().len(), 64 + 10 * 20 * 32);"
)

replace_once(
    "core/src/title.rs",
    '    draw(&mut img, "PRESS START", 136, 2);\n',
    ""
)
title_tests = root / "core/src/title.rs"
title_source = title_tests.read_text(encoding="utf-8")
if title_source.count("assert!(img.contains(&2));") != 2:
    raise SystemExit("core/src/title.rs: expected two title-prompt assertions")
title_tests.write_text(title_source.replace("assert!(img.contains(&2));", "assert!(!img.contains(&2));"), encoding="utf-8")
print("Patched GBA player: timed title screen and replay prompt.")
