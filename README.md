# T3 YaN

<img src="./assets/yan/macos.png" width="96" height="96" alt="T3 YaN app icon" />

**T3 YaN is an unofficial macOS fork of [T3 Code](https://github.com/pingdotgg/t3code).** It is independently maintained and unaffiliated with T3 Tools, Inc.

YaN adds [Proton Pass sign-in](./docs/user/browser-proton-pass.md) to the built-in browser. When you ask it to sign in, it uses the local Proton Pass CLI to match the site against saved logins.

## Build for macOS

Install the Node and pnpm versions in [package.json](./package.json), Xcode command-line tools, and Rust. From a checkout of the `yan` branch, run:

```sh
pnpm install --frozen-lockfile
pnpm exec vp run dist:desktop:artifact --platform mac --target dir --arch arm64 --build-version 0.1.13 --output-dir release
```

The app bundle is in the platform directory under `release/`. Use `--arch x64` when building on an Intel Mac. The local build uses ad hoc signing.
Set `--build-version` to the upstream release version when updating the fork.

## Mobile access

The stock iOS and Android apps connect to a reachable, compatible YaN backend with a pairing link over LAN or Tailscale. The Mac hosts the agents and schedules. See the [upstream remote access guide](https://github.com/pingdotgg/t3code/blob/main/docs/user/remote-access.md).

## Upstream updates

The `main` branch tracks upstream. The `yan` branch contains the fork changes. To refresh the upstream mirror on GitHub and bring a tested upstream release into YaN:

```sh
gh repo sync ynnickw/t3-yan --branch main
git remote add upstream https://github.com/pingdotgg/t3code.git
git fetch upstream --tags
git switch yan
git merge <upstream-release-tag>
```

Add the `upstream` remote once. Build and test the merged version against isolated data before replacing your installed app.

Source code is available under the [MIT License](./LICENSE).
