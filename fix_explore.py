import re

with open("frontend/src/pages/Explore.tsx", "r") as f:
    content = f.read()

content = content.replace(
    "import { useSearchParams } from 'react-router-dom'",
    "import { useLocation, useSearchParams } from 'react-router-dom'"
)

blocks = []
parts = content.split('<<<<<<< HEAD\n')
new_content = parts[0]

for part in parts[1:]:
    head_part, rest = part.split('=======\n', 1)
    their_part, tail = rest.split('>>>>>>> d1793a6497ed7e7d8e273a32a23e2ef55cd4946b\n', 1)
    blocks.append((head_part, their_part, tail))

# Conflict 1
h1, t1, tail1 = blocks[0]
t1 = re.sub(r'const (Watch|Robot|Cloud|Factory|Audio|School)Icon = \(\) => \([^)]+\)\n', '', t1, flags=re.DOTALL)
lines = t1.split('\n')
filtered = []
skip = False
for line in lines:
    if line.startswith('const ') and 'Icon = () => (' in line:
        skip = True
    if skip and line.startswith(')'):
        skip = False
        continue
    if not skip:
        filtered.append(line)
new_content += '\n'.join(filtered) + tail1

# Conflict 2
h2, t2, tail2 = blocks[1]
new_content += h2 + tail2

# Conflict 3
h3, t3, tail3 = blocks[2]
combined3 = t3 + """
  const location = useLocation()
  const anatomyRef = useRef<HTMLElement | null>(null)

  // Scroll to the matching section when arriving with #hash in the URL.
  useEffect(() => {
    if (location.hash === '#anatomy' && anatomyRef.current) {
      anatomyRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
  }, [location.hash])
"""
new_content += combined3 + tail3

# Conflict 4
h4, t4, tail4 = blocks[3]
h4 = h4.replace('goToSearch', 'seedSearch')

start_marker = "        ) : (\n          <>\n"
end_marker = "          </>\n        )}\n\n        <ComponentDetailModal"

if start_marker in t4 and end_marker in t4:
    start_idx = t4.find(start_marker) + len(start_marker)
    end_idx = t4.find(end_marker)
    t4 = t4[:start_idx] + h4 + t4[end_idx:]

new_content += t4 + tail4

with open("frontend/src/pages/Explore.tsx", "w") as f:
    f.write(new_content)

