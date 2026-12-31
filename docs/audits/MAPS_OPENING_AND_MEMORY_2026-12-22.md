# World Map and Neural Map: opening, layers and memory, 2026-12-22

Made-up records and answers. Google's map is a stand-in without a key: the time and the memory of its own ground are not in these numbers. Every outside answer comes after 400 ms.

## Opening

One Mac. "Before" was measured on the development server, "now" on the development server and on the built files.

| | Before | Now | Now, built files |
| --- | --- | --- | --- |
| World Map, first opening: seen | 2,399 ms | 2,450 ms | 759 ms |
| Work over 50 ms in one piece | 6 times, 823 ms | 3 times, 203 ms | 3 times, 206 ms |
| Back after 4 s: seen | 486 ms, map made again, 21 requests | 146 ms, same map, 1 request | 74 ms, same map, 1 request |
| Neural Map back: seen | 602 ms, 6 to 7 requests | 132 ms | 105 ms, 1 request |
| A layer switched on again: first mark | 48 to 230 ms, 8 to 11 requests | 116 to 171 ms, 0 requests | 63 to 152 ms, 0 requests |

The first opening is not faster on the same server; it only holds the page for a shorter time. A layer that is switched on again asks for nothing, but its first mark comes at about the same time as before.

## Memory of the window

Browser run 51096324266, window 1,470 x 830 at double density, live data after a full collection. Graphics are counted from the calls that the page makes.

| | Data | Graphics |
| --- | ---: | ---: |
| World Map open with five more layers | 59.8 MB | 92.7 MB |
| World Map at rest, over the state after it was let go | 15.7 MB | 12.4 MB (its picture, 80 MB, stayed before) |
| Neural Map open, 300 records | 52.3 MB | 141.4 MB |
| Neural Map at rest, over the state after it was let go | 5.5 MB | 12.0 MB (its picture, 129 MB, stayed before) |

World Map rests for 2 minutes and Neural Map for 10. Both go at once when the person is away.

## Memory of the server

230,000 made-up towns and 1.4 million outline points, heap and external (tests/worldLayerMemory.test.ts).

| | Before | Now |
| --- | ---: | ---: |
| Before the reads | 23.0 MB | 23.0 MB |
| After towns, borders and 60 places | 129 MB | 27.0 MB |
| After the person left | 129 MB | 23.6 MB |

"Before" adds the two stores as they were measured alone (23.6 and 82.7 MB) to the first line.
