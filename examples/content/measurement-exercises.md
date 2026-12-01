# Measurement exercises

Use the original readings to check each conversion. Report distances in metres.

## 1. Convert a single reading

**Q1. Which entry gives the same distance as 125 cm?**

- A. 0.125 m
- B. 1.25 m ✓
- C. 12.5 m
- D. 125 m

## 2. Combine two readings

**Q2. A path has two measured sections, 125 cm and 350 mm. What is its total length in metres to the nearest centimetre?**

**Solution**

Convert both sections to metres before adding them.

$$
\ell = \frac{125}{100}\,\mathrm{m} + \frac{350}{1\,000}\,\mathrm{m} = 1.60\,\mathrm{m}
$$

```java
double firstSection = 125 / 100.0;
double secondSection = 350 / 1000.0;
double totalMetres = firstSection + secondSection;
System.out.printf("%.2f m%n", totalMetres);
```
