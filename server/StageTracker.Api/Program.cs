using StageTracker.Api;

var builder = WebApplication.CreateBuilder(args);

builder.Services.AddOpenApi();

var corsOrigins = builder.Configuration.GetSection("Cors:Origins").Get<string[]>()
    ?? ["http://localhost:5173", "http://127.0.0.1:5173"];
builder.Services.AddCors(options => options.AddDefaultPolicy(policy =>
    policy.WithOrigins(corsOrigins).AllowAnyHeader().AllowAnyMethod()));

var app = builder.Build();

Database.Initialize(app.Configuration);

app.UseCors();
app.MapOpenApi(); // /openapi.json — source for the generated TypeScript client
app.MapStageTrackerEndpoints();
app.MapRoundEndpoints();
app.MapContactEventEndpoints();
app.MapAttachmentEndpoints();

app.Run();
