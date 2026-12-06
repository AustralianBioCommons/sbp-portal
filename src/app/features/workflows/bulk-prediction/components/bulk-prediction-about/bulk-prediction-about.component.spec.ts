import { ComponentFixture, TestBed } from "@angular/core/testing";
import { provideRouter } from "@angular/router";
import { BulkPredictionAboutComponent } from "./bulk-prediction-about.component";

describe("BulkPredictionAboutComponent", () => {
  let fixture: ComponentFixture<BulkPredictionAboutComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [BulkPredictionAboutComponent],
      providers: [provideRouter([])],
    }).compileComponents();

    fixture = TestBed.createComponent(BulkPredictionAboutComponent);
    fixture.detectChanges();
  });

  it("should create", () => {
    expect(fixture.componentInstance).toBeTruthy();
  });

  it("renders the updated pipeline, credits, and input configuration content", () => {
    const element: HTMLElement = fixture.nativeElement;
    const text = (element.textContent ?? "").replace(/\s+/g, " ");

    expect(text).toContain("This workflow enables the structure prediction");
    expect(text).toContain("Multiple Sequence Alignment (MSA) generation");
    expect(text).toContain("MMSeqs2-based colabfold_search process");
    expect(text).toContain("Number of entries with length 3001-4000:");
    expect(text).toContain(
      "(20 x 1) + (10 x 3) + (5 x 5) + (1 x 9) = 84 credits"
    );
    expect(text).toContain(
      "(20 x 3) + (10 x 10) + (5 x 20) + (1 x 50) = 310 credits"
    );
    expect(text).toContain("Protein Sequences");
    expect(text).toContain("Minimum: 10 sequences.");
    expect(element.querySelectorAll("app-citation-link").length).toBe(5);
    const singlePredictionLinks = Array.from(element.querySelectorAll("a"))
      .map((link) => link.getAttribute("href") ?? "")
      .filter((href) =>
        href.includes("/structure-prediction/single-prediction")
      );
    expect(singlePredictionLinks.length).toBe(3);
  });
});
