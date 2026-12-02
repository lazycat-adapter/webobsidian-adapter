"""Validate the delivered runtime image and the inject files before packaging."""
from pathlib import Path

import yaml


def verify(project):
    manifest = yaml.safe_load((project / "lzc-manifest.yml").read_text())
    image = manifest["services"]["webobsidian"]["image"]
    if not image.startswith("registry.lazycat.cloud/"):
        raise ValueError(f"WebObsidian has not been copied to the official registry: {image}")

    content = (project / "content").resolve()
    prefix = "file:///lzcapp/pkg/content/"
    for inject in manifest["application"]["injects"]:
        for action in inject["do"]:
            source = action["src"]
            if source.startswith(prefix):
                file = (content / source.removeprefix(prefix)).resolve()
                if not file.is_relative_to(content) or not file.is_file():
                    raise ValueError(f"Missing packaged inject: {source}")


if __name__ == "__main__":
    verify(Path(__file__).resolve().parents[1])
