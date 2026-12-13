async function loadDownloads() {
  const status = document.getElementById("download-status");
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(
      "https://api.github.com/repos/etufarini/straggler/releases/latest",
      { signal: controller.signal, credentials: "omit" },
    );
    if (!response.ok) throw new Error("Release request failed");

    const release = await response.json();
    const version = /^straggler-v(\d+\.\d+\.\d+)$/.exec(release.tag_name)?.[1];
    if (
      !version ||
      !Array.isArray(release.assets) ||
      release.draft ||
      release.prerelease
    ) {
      throw new Error("Unexpected release");
    }

    // Only link uploaded assets from this exact repository and release.
    const base = `https://github.com/etufarini/straggler/releases/download/straggler-v${version}/`;
    const assets = release.assets.filter(
      (asset) =>
        asset?.state === "uploaded" &&
        typeof asset.name === "string" &&
        Number.isSafeInteger(asset.size) &&
        asset.size > 0 &&
        asset.browser_download_url === base + asset.name,
    );
    const checksum = assets.find((asset) => asset.name === "SHA256SUMS");
    if (!checksum) throw new Error("Missing checksums");
    document.getElementById("checksums").href = checksum.browser_download_url;

    const cuda = assets
      .map((asset) =>
        /^straggler_([\d.]+)_cuda-(\d+\.\d+)_amd64\.deb$/.exec(asset.name),
      )
      .filter((match) => match?.[1] === version);
    const packages = {
      mac: `Straggler-${version}-macos-arm64.dmg`,
      cpu: `straggler_${version}_amd64.deb`,
      vulkan: `straggler_${version}_vulkan_amd64.deb`,
      cuda: cuda.length === 1 ? cuda[0][0] : null,
    };

    let missing = false;
    for (const [id, name] of Object.entries(packages)) {
      const link = document.getElementById(id);
      const asset = assets.find((item) => item.name === name);
      if (!asset) {
        missing = true;
        continue;
      }
      if (id === "cuda") {
        document.getElementById("cuda-version").textContent = " " + cuda[0][2];
      }
      const details = document.createElement("small");
      details.textContent = `v${version} · ${(asset.size / 1048576).toFixed(1)} MiB`;
      const platform = link.parentElement.querySelector("h3").textContent;
      link.setAttribute(
        "aria-label",
        `${link.textContent} for ${platform}, ${details.textContent}`,
      );
      link.append(details);
      link.href = asset.browser_download_url;
      link.hidden = false;
    }
    if (missing) {
      status.textContent =
        "Some direct downloads are unavailable. Check the latest release on GitHub.";
    }
  } catch {
    status.textContent =
      "Direct downloads could not be loaded. Get Straggler from the latest release on GitHub.";
  } finally {
    clearTimeout(timeout);
  }
}

loadDownloads();
