# Photos

Each photo has a day and a night version. A new file with the same name and shape drops straight in, and the build makes all sizes from it.

| File | Shape | Where |
|---|---|---|
| `hero-day.jpg`, `hero-night.jpg` | 3840 x 2560 | the gate on the front page, and behind the title of every page |
| `beyond-day.jpg`, `beyond-night.jpg` | 1240 x 2203 | what is seen when the gate opens |
| `plate-day.jpg`, `plate-night.jpg` | 3840 x 1280 | the bolt |

The gate that opens is cut from the hero photo. If its arch sits elsewhere in a new photo, the numbers in `.gate` and `.leaf` in `app/site.css` have to move with it.
