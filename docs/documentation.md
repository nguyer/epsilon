# Maintaining the εpsilon user guide

The [published guide](https://nguyer.github.io/epsilon/) is a static site. Its source is in [guide](guide/index.md). The API, database, authentication and application builds are independent of the documentation build.

## Preview locally

From the repository root, use the project's Node and pnpm versions. After installing dependencies, run the following commands.

```sh
pnpm docs:build
python3 -m http.server 8080 --bind 127.0.0.1 --directory dist/docs
```

Visit [localhost:8080](http://localhost:8080). Rebuild after edits. To exercise the version selector with a local stand-in for the release, run `pnpm docs:build docs/guide v0.preview`. To test a different release, substitute the path to its extracted guide folder and the release tag.

## Add or update a page

1. Edit Markdown under `docs/guide`. For a new page add its filename without the extension to [nav.json](guide/nav.json). The order determines previous and next links. Keep filenames stable when renaming page titles so version switching keeps the reader on the same page.
2. Start with a single plain-text H1 and a short introduction. Use unique plain-text H2 headings for tasks. These headings populate the page outline and section search. Link to other pages using relative Markdown links such as `[Playback](charts-audio.md)`.
3. Capture a 1232 × 780 JPEG in a disposable demo instance using fictional names, music and artwork. Avoid real accounts, browser chrome, addresses, credentials or license-restricted material. Save it as `images/lowercase-name.jpg` and use standalone Markdown image syntax with a descriptive caption as the alt text. The site adds zoom controls.
4. Run `pnpm format:check` and `pnpm docs:build`. The builder checks local page links, destination headings and screenshot files. Check the rendered pages on a narrow screen and try a search with Ctrl K or Command K.

## Maintain the Latin American Spanish guide

Add a matching page under [es-419](guide/es-419/index.md) for every English page. Use the same filename, section order and screenshot filenames. Translate the headings, instructions and image descriptions using the labels in [the app catalog](../packages/i18n/src/es.json). Capture each view again with the account language set to Spanish. Save the localized JPEG under `docs/guide/es-419/images/` and link to `images/name.jpg` in both editions. Wait for the bundled Inter font and all preview images to finish loading before capturing the page. Keep the English anchor IDs in links so switching languages preserves the section. Translate navigation groups and site controls in [ui.json](guide/es-419/ui.json).

The build checks for missing translations, section counts and screenshot sets. Test both `/es-419/` and `/latest/es-419/`. Each has its own search index. If a release predates the translation, its English guide stays available and the latest commit offers both languages.

## Publish with GitHub Pages

In repository **Settings → Pages → Build and deployment**, select **GitHub Actions** as the source. The [Documentation workflow](../.github/workflows/docs.yml) builds pull requests without deploying. Pushes to main, release changes and manual runs rebuild and deploy a single Pages artifact. Allow the appropriate release tags in the github-pages environment if your repository restricts deployments by ref.

The root uses the guide from the tag returned by [GitHub’s latest release endpoint](https://docs.github.com/en/rest/releases/releases#get-the-latest-release). Until a release includes the guide, the root displays main. The `latest/` path always contains the main branch guide. A missing page in the other version takes the reader to its start page. Both versions use the generator and styling from main and have separate search indexes and images.

If you publish a release using an automated workflow whose token does not trigger other workflows, manually run **Documentation** or push to main to refresh the release snapshot. See [GitHub’s Pages workflow guide](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages).
