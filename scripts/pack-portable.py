#!/usr/bin/env python3
"""Package ArkV2 with official prebuilt Electron releases, no native compilation."""
import argparse, hashlib, json, os, pathlib, plistlib, re, shutil, stat, subprocess, tempfile, urllib.request, zipfile

ROOT = pathlib.Path(__file__).resolve().parents[1]
CACHE = ROOT / ".cache" / "portable-electron"
def run(*args):
    subprocess.run(args, cwd=ROOT, check=True)
def digest(file):
    with file.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()
def download(url, dest):
    if not dest.exists():
        part = dest.with_suffix(dest.suffix + ".part")
        with urllib.request.urlopen(url, timeout=120) as response, part.open("wb") as stream:
            shutil.copyfileobj(response, stream)
        part.replace(dest)
def runtime(target):
    lock = (ROOT / "yarn.lock").read_text()
    version = re.search(r'^electron@[^\n]*:\n  version "([0-9.]+)"', lock, re.M)[1]
    CACHE.mkdir(parents=True, exist_ok=True)
    name = f"electron-v{version}-{target}.zip"
    base = f"https://github.com/electron/electron/releases/download/v{version}/"
    sums = CACHE / f"SHASUMS256-{version}.txt"
    download(base + "SHASUMS256.txt", sums)
    archive = CACHE / name
    download(base + name, archive)
    expected = next(line.split()[0] for line in sums.read_text().splitlines() if line.split()[-1].lstrip("*") == name)
    if digest(archive) != expected:
        raise RuntimeError("Electron checksum mismatch")
    return archive
def unpack(archive, dest):
    # Electron's macOS frameworks contain Unix symlinks. Preserve these and executable bits.
    with zipfile.ZipFile(archive) as z:
        for info in z.infolist():
            member = pathlib.PurePosixPath(info.filename)
            if member.is_absolute() or ".." in member.parts or "\\" in info.filename:
                raise RuntimeError("Unsafe Electron archive member")
            out = dest.joinpath(*member.parts)
            out.parent.mkdir(parents=True, exist_ok=True)
            mode = info.external_attr >> 16
            if info.is_dir():
                out.mkdir(exist_ok=True)
            elif stat.S_ISLNK(mode):
                target = z.read(info).decode()
                if pathlib.Path(target).is_absolute() or not (out.parent / target).resolve().is_relative_to(dest.resolve()):
                    raise RuntimeError("Unsafe framework link")
                out.symlink_to(target)
            else:
                with z.open(info) as source, out.open("wb") as target:
                    shutil.copyfileobj(source, target)
                if mode:
                    out.chmod(mode & 0o777)
def archive_tree(source, output):
    if output.exists():
        raise RuntimeError(f"Refusing to overwrite {output}")
    tmp = output.with_suffix(".zip.part")
    try:
        with zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED, compresslevel=2) as z:
            for file in sorted(source.rglob("*")):
                name = str(file.relative_to(source)).replace(os.sep, "/")
                if file.is_symlink():
                    info = zipfile.ZipInfo(name)
                    info.create_system = 3
                    info.external_attr = (stat.S_IFLNK | 0o777) << 16
                    z.writestr(info, os.readlink(file))
                elif file.is_file():
                    z.write(file, name)
                elif file.is_dir():
                    z.write(file, name + "/")
        with zipfile.ZipFile(tmp) as z:
            if z.testzip():
                raise RuntimeError("ZIP verification failed")
        tmp.replace(output)
    finally:
        tmp.unlink(missing_ok=True)
    output.with_suffix(".zip.sha256").write_text(f"{digest(output)}  {output.name}\n")
def client_stage(dest, release):
    if not (ROOT / "build" / "index.html").is_file():
        raise RuntimeError("Build renderer first (yarn build)")
    run("node", "scripts/generate_build_signature.js")
    dest.mkdir()
    for name in ("build", "electron"):
        shutil.copytree(ROOT / name, dest / name, symlinks=True)
    (dest / "server").mkdir()
    shutil.copy2(ROOT / "server/network.cjs", dest / "server/network.cjs")
    pkg = json.loads((ROOT / "package.json").read_text())
    pkg.update(productName="ArkV2", arkv2NativeHelpers=False, arkv2ReleaseTag=release["tag"])
    (dest / "package.json").write_text(json.dumps(pkg, indent=2))
    run("node", "scripts/stage-runtime-deps.cjs", str(dest))
def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--target", choices=["win32-x64", "darwin-arm64", "darwin-x64"], required=True)
    parser.add_argument("--signer", default=os.environ.get("ARKV2_MAC_SIGNER"), help="Path to rcodesign on non-Mac hosts")
    args = parser.parse_args()
    release = json.loads(subprocess.check_output(["node", "scripts/arkv2-version.cjs", "--json"], cwd=ROOT))
    if release["revision"] == "local" or release["tag"].endswith("-dirty"):
        raise RuntimeError("Build from a clean committed source tree")
    output_dir = ROOT / "dist" / "portable" / release["tag"]
    output_dir.mkdir(parents=True, exist_ok=True)
    archive = runtime(args.target)
    with tempfile.TemporaryDirectory(prefix="arkv2-portable-") as directory:
        stage = pathlib.Path(directory)
        unpack(archive, stage)
        if args.target == "win32-x64":
            resources = stage / "resources"
            (resources / "default_app.asar").unlink(missing_ok=True)
            run("node", "-e", "require('./scripts/package-server-win.cjs').prepareStage(JSON.parse(process.argv[1]),process.argv[2])", json.dumps(release), str(resources / "app"))
            (stage / "electron.exe").rename(stage / "ArkV2 Server.exe")
            shutil.copy2(ROOT / "LICENSE", stage / "LICENSE-ArkV2.txt")
            (stage / "README-ArkV2.txt").write_text("Extract all files, then open ArkV2 Server.exe. Unsigned development package.\n")
            output = output_dir / f"ArkV2-Server-{release['tag']}-Windows-x64.zip"
        else:
            app = stage / "Electron.app"
            contents = app / "Contents"
            resources = contents / "Resources"
            (resources / "default_app.asar").unlink(missing_ok=True)
            client_stage(resources / "app", release)
            shutil.copytree(ROOT / "src/public", resources / "public")
            shutil.copy2(ROOT / "src/public/icon.png", resources / "icon.png")
            shutil.copy2(ROOT / "THIRD_PARTY_NOTICES.md", resources / "THIRD_PARTY_NOTICES.md")
            shutil.copy2(ROOT / "LICENSE", resources / "LICENSE-ArkV2.txt")
            info = contents / "Info.plist"
            properties = plistlib.loads(info.read_bytes())
            properties.update(CFBundleName="ArkV2", CFBundleDisplayName="ArkV2", CFBundleExecutable="ArkV2", CFBundleIdentifier="com.arkv2.desktop", NSLocalNetworkUsageDescription="ArkV2 connects to your personal game server on your local network.")
            if properties.get("CFBundleIconFile"):
                shutil.copy2(ROOT / "branding/ark-icon.icns", resources / properties["CFBundleIconFile"])
            (contents / "MacOS" / "Electron").rename(contents / "MacOS" / "ArkV2")
            info.write_bytes(plistlib.dumps(properties))
            renamed = stage / f"ArkV2-{release['tag']}.app"
            app.rename(renamed)
            if args.signer:
                run(args.signer, "sign", str(renamed))
            elif shutil.which("codesign"):
                run("codesign", "--force", "--deep", "--sign", "-", str(renamed))
                run("codesign", "--verify", "--deep", "--strict", str(renamed))
            else:
                raise RuntimeError("A macOS ad-hoc signer is required; set ARKV2_MAC_SIGNER to rcodesign")
            output = output_dir / f"ArkV2-macOS-{release['tag']}-{args.target.split('-')[1]}.zip"
        archive_tree(stage, output)
        print(output)
if __name__ == "__main__":
    main()
