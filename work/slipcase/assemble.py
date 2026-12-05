"""Build the catalogue shared by the local shelf and both phones."""
import argparse
from pathlib import Path
from build_mobile import RELEASE, assemble

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--release", action="store_true", help="Build the current mobile release.")
    parser.add_argument("--catalog", type=Path, help="Use a saved workbench catalogue for an offline build.")
    args = parser.parse_args()
    assemble(RELEASE, args.catalog)
    previous_entry = RELEASE.parents[1] / "slipcase"
    if not previous_entry.exists():
        previous_entry.symlink_to(Path("mobile-release/slipcase"),target_is_directory=True)
