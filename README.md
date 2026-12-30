# Epsilon

_One app for every worship service._

Plan your order of service. Schedule volunteers. Build your song repertoire. Resource your musicians. Auto-generate lyric slides. All to the glory of God.

![Four views of the same service in Epsilon, showing the service plan, Slides controller, projected lyrics, and Charts with the multitrack mixer](docs/screenshots/workspace-banner.jpg)

[![The six Epsilon apps. Plans builds services and schedules the team. Slides presents lyrics, media, and countdowns. Media organizes presentation files. Songs keeps arrangements, charts, and tracks together. Charts: Rehearse and play live with charts and multitracks. People manages accounts, groups, roles, and access.](docs/screenshots/app-overview.png)](docs/screenshots/app-overview.png)

## A blessing for the whole church

Epsilon is designed to get everyone who is serving on the same page. Pastors, worship leaders, musicians, A/V techs, and Sunday school teachers can all benefit from the organization and planning that Epsilon provieds. Church members will benefit from having correct song lyrics, an orderly worship service, and a clear plan every week.

## First class tools for musicians

Worship is a lot more than music, but music is one of the most technical parts of a worship service. That's why Epsilon has best-in-class tools for musicians, from planning, to rehearsal, to playing live with multitracks. Annotate your chord charts, or PDF musical scores. Transpose charts on the fly with a capo. Solo the track for your instrument to learn your part. Epsilon has what musicians need.

## Built on the mission field, for the mission field

In Matthew 28:18-20, Jesus says:

**“All authority in heaven and on earth has been given to me. Go therefore and make disciples of all nations, baptizing them in the name of the Father and of the Son and of the Holy Spirit, teaching them to observe all that I have commanded you. And behold, I am with you always, to the end of the age.”**

We are passionate about fulfilling this Great Commission, and equipping churches with technology that help reach more people with the Good News of the Gospel.

Epsilon was built by missionaries on the mission field, with first hand experience of the needs of new, small churches throughout the world.

### Available in multiple languages

Having the Bible available in the heart language of the people is a critical part of the Great Commission. Having software available in people's first language is also really useful. That's why Epsilon is fully internationalized, with support for even more languages coming soon.

### Simple to use

We're not trying to solve every possible problem or compete with every feature that big, expensive commercial products offer. We offer what a church needs to have orderly worship in a software package that is easy to learn and use.

### Runs in a browser

You use all of Epsilon's features right in your browser. Volunteers don't need to install anything. Or for a more integrated experience, you can install Epsilon as a Progressive Web App on your tablet or smartphone.

### Offline ready

Many church plants and churches on the mission field don't have WiFi, or even cell signal in their church building. Epsilon is built to be able to save everything you need offline so you can take it with you to remote locations to hold worship services.

## Why the name Epsilon?

"ε" (epsilon) is the fifth letter of the Greek alphabet. The New Testament was originally written in Greek and "ε" is the first letter of the Greek words for "church" and "gospel".

## Run Epsilon

With Docker and Docker Compose installed, run these commands from the repository checkout:

```sh
cp .env.example .env
# Set POSTGRES_PASSWORD in .env before starting the stack.
docker compose up --build -d --wait
```

Open [localhost:3001](http://localhost:3001) and create the first Admin account. To try the workflow, add a song in **Songs**, schedule it in **Plans**, then open that service in **Charts** or **Slides**.

## Documentation

- [User guide and tutorials](https://nguyer.github.io/epsilon/) · [Guía en español](https://nguyer.github.io/epsilon/es-419/) · [Build the guide locally](docs/documentation.md)
- [Preview releases and downloads](docs/previews.md)
- [Docker images and Compose deployment](docs/docker-images.md)
- [Kubernetes deployment with Helm](charts/epsilon/README.md)
- [Storage, backups, and hosted operation](docs/storage-operations.md)
- [Local development and testing](docs/development.md)
- [Native iPad builds and MIDI pedals](apps/ios/README.md)
- [Native Android builds and MIDI pedals](apps/android/README.md)
- [MCP integration for ChatGPT and other clients](docs/mcp.md)
- [Architecture and application behavior](docs/architecture.md)

## License

Epsilon is available under the [MIT License](LICENSE). Third-party assets retain their own license terms.
